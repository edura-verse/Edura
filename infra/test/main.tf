# Test environment on the Google Cloud Free Tier (us-central1). Applied by
# .github/workflows/deploy-test.yml; state lives in the Cloudflare R2 bucket edura-tfstate.
#
# Terraform owns the infrastructure and the secret CONTAINERS. Secret values are generated once by
# the workflow straight into Secret Manager, so no password ever sits in state, git or a log.
# Free Tier: e2-micro + 30 GB standard disk, no external IP and no Cloud NAT (the VM reaches Google
# services through Private Google Access only), Cloud Run capped at one instance.

terraform {
  required_version = ">= 1.10"
  required_providers {
    google = { source = "hashicorp/google", version = "~> 7.0" }
  }
  # R2's S3 API. The endpoint (it contains the Cloudflare account ID) and the keys come from the
  # workflow: -backend-config=backend.hcl and AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY.
  backend "s3" {
    bucket                      = "edura-tfstate"
    key                         = "test/terraform.tfstate"
    region                      = "auto"
    use_lockfile                = true
    use_path_style              = true
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
  }
}

variable "project_id" { type = string }
variable "deploy_sa" {
  type        = string
  description = "Email of the GitHub deploy service account (Workload Identity Federation)."
}

locals {
  region  = "us-central1"
  zone    = "us-central1-a"
  db_ip   = "10.20.1.10"
  run_net = "10.20.8.0/22"
  labels  = { env = "test", free-tier = "true" }

  # Secret -> service accounts that may read it.
  secrets = {
    "edura-db-vm"        = ["db"]             # postgres superuser password + server TLS key/cert
    "edura-database-url" = ["run"]            # app_runtime connection string
    "edura-app-key"      = ["run"]            # APP_ENCRYPTION_KEY
    "edura-db-ca"        = ["run", "migrate"] # CA certificate that signed the database certificate
    "edura-migrate-env"  = ["migrate"]        # admin/migrator/platform URLs for bootstrap + migrations
  }
}

provider "google" {
  project        = var.project_id
  region         = local.region
  zone           = local.zone
  default_labels = local.labels
}

resource "google_project_service" "api" {
  for_each = toset([
    "artifactregistry.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "compute.googleapis.com",
    "iam.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
  ])
  service            = each.key
  disable_on_destroy = false
}

# ---------------------------------------------------------------- images
resource "google_artifact_registry_repository" "edura" {
  repository_id          = "edura"
  location               = local.region
  format                 = "DOCKER"
  cleanup_policy_dry_run = false
  cleanup_policies {
    id     = "keep-3"
    action = "KEEP"
    most_recent_versions { keep_count = 3 }
  }
  cleanup_policies {
    id     = "delete-older"
    action = "DELETE"
    condition { older_than = "86400s" }
  }
  depends_on = [google_project_service.api]
}

# ---------------------------------------------------------------- network
resource "google_compute_network" "edura" {
  name                    = "edura"
  auto_create_subnetworks = false
  depends_on              = [google_project_service.api]
}

resource "google_compute_subnetwork" "db" {
  name                     = "db"
  network                  = google_compute_network.edura.id
  ip_cidr_range            = "10.20.1.0/24"
  private_ip_google_access = true
}

# Cloud Run Direct VPC egress addresses.
resource "google_compute_subnetwork" "run" {
  name                     = "run"
  network                  = google_compute_network.edura.id
  ip_cidr_range            = local.run_net
  private_ip_google_access = true
}

# A custom VPC denies all other ingress by default.
resource "google_compute_firewall" "postgres" {
  name          = "edura-db-postgres"
  network       = google_compute_network.edura.id
  source_ranges = [local.run_net]
  target_tags   = ["edura-db"]
  allow {
    protocol = "tcp"
    ports    = ["5432"]
  }
}

resource "google_compute_firewall" "iap_ssh" {
  name          = "edura-db-iap-ssh"
  network       = google_compute_network.edura.id
  source_ranges = ["35.235.240.0/20"] # Identity-Aware Proxy TCP forwarding only
  target_tags   = ["edura-db"]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# ---------------------------------------------------------------- identities
resource "google_service_account" "sa" {
  for_each     = { db = "Edura database VM", run = "Edura Cloud Run service", migrate = "Edura migration job" }
  account_id   = "edura-${each.key}"
  display_name = each.value
  depends_on   = [google_project_service.api]
}

# The deploy identity runs the service and the job as these accounts.
resource "google_service_account_iam_member" "deploy_acts_as" {
  for_each           = toset(["run", "migrate"])
  service_account_id = google_service_account.sa[each.key].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${var.deploy_sa}"
}

resource "google_project_iam_member" "db_logs" {
  for_each = toset(["roles/logging.logWriter", "roles/monitoring.metricWriter"])
  project  = var.project_id
  role     = each.key
  member   = google_service_account.sa["db"].member
}

# ---------------------------------------------------------------- secrets (containers only)
resource "google_secret_manager_secret" "s" {
  for_each  = local.secrets
  secret_id = each.key
  replication {
    user_managed {
      replicas { location = local.region }
    }
  }
  depends_on = [google_project_service.api]
}

resource "google_secret_manager_secret_iam_member" "reader" {
  for_each = merge([
    for secret, readers in local.secrets : { for r in readers : "${secret}/${r}" => { secret = secret, sa = r } }
  ]...)
  secret_id = google_secret_manager_secret.s[each.value.secret].id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.sa[each.value.sa].member
}

# ---------------------------------------------------------------- database VM
resource "google_compute_instance" "db" {
  name                      = "edura-db"
  machine_type              = "e2-micro"
  tags                      = ["edura-db"]
  deletion_protection       = true
  allow_stopping_for_update = true

  boot_disk {
    initialize_params {
      image = "cos-cloud/cos-stable"
      size  = 30
      type  = "pd-standard"
    }
  }

  # No access_config block: no external IP.
  network_interface {
    subnetwork = google_compute_subnetwork.db.id
    network_ip = local.db_ip
  }

  service_account {
    email  = google_service_account.sa["db"].email
    scopes = ["cloud-platform"]
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  metadata = {
    enable-oslogin         = "TRUE"
    google-logging-enabled = "true"
    startup-script         = file("${path.module}/db-startup.sh")
  }

  lifecycle {
    ignore_changes = [boot_disk[0].initialize_params[0].image]
  }

  depends_on = [google_secret_manager_secret_iam_member.reader]
}

output "db_ip" { value = local.db_ip }
