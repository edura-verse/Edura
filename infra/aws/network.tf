# VPC 10.30.0.0/16, one /20 block per tier (room for 16 /24 subnets each), two AZs per tier.
#
#   tier    block            subnets (a / b)                    route
#   public  10.30.0.0/20     10.30.0.0/24  / 10.30.1.0/24       internet gateway   <- the host today
#   app     10.30.16.0/20    10.30.16.0/24 / 10.30.17.0/24      none (S3 endpoint) <- app servers behind a load balancer later
#   data    10.30.32.0/20    10.30.32.0/24 / 10.30.33.0/24      none (S3 endpoint) <- RDS/DB host later; NACL allows 5432 from public+app only
#
# Subnets, route tables, NACLs and the S3 gateway endpoint cost nothing. There is deliberately no
# NAT gateway (~$33/month): private subnets get AWS-hosted package repos and S3 through the endpoint.

resource "aws_vpc" "main" {
  cidr_block           = "10.30.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = local.name }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = local.name }
}

locals {
  subnets = {
    public-a = { cidr = "10.30.0.0/24", az = 0, tier = "public" }
    public-b = { cidr = "10.30.1.0/24", az = 1, tier = "public" }
    app-a    = { cidr = "10.30.16.0/24", az = 0, tier = "app" }
    app-b    = { cidr = "10.30.17.0/24", az = 1, tier = "app" }
    data-a   = { cidr = "10.30.32.0/24", az = 0, tier = "data" }
    data-b   = { cidr = "10.30.33.0/24", az = 1, tier = "data" }
  }
}

resource "aws_subnet" "s" {
  for_each                = local.subnets
  vpc_id                  = aws_vpc.main.id
  cidr_block              = each.value.cidr
  availability_zone       = local.azs[each.value.az]
  map_public_ip_on_launch = false # only the host asks for a public address, explicitly
  tags                    = { Name = "${local.name}-${each.key}", Tier = each.value.tier }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
  tags = { Name = "${local.name}-public" }
}

resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name}-private" }
}

resource "aws_route_table_association" "s" {
  for_each       = aws_subnet.s
  subnet_id      = each.value.id
  route_table_id = local.subnets[each.key].tier == "public" ? aws_route_table.public.id : aws_route_table.private.id
}

resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.public.id, aws_route_table.private.id]
  tags              = { Name = "${local.name}-s3" }
}

# The default security group allows all traffic between its members: strip every rule.
resource "aws_default_security_group" "default" {
  vpc_id = aws_vpc.main.id
}

# Data tier: PostgreSQL from the public and app tiers only, replies back to them, nothing else.
resource "aws_network_acl" "data" {
  vpc_id     = aws_vpc.main.id
  subnet_ids = [aws_subnet.s["data-a"].id, aws_subnet.s["data-b"].id]
  ingress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "10.30.0.0/19"
    from_port  = 5432
    to_port    = 5432
  }
  egress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "10.30.0.0/19"
    from_port  = 1024
    to_port    = 65535
  }
  tags = { Name = "${local.name}-data" }
}

# The host: nothing may connect in. It only dials out (rules below, including Supabase on 5432).
# Never edit the description: AWS cannot change it in place, so Terraform would replace the group.
resource "aws_security_group" "host" {
  name        = "${local.name}-host"
  description = "No inbound. Outbound HTTPS and the Cloudflare Tunnel only."
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-host" }
}

resource "aws_vpc_security_group_egress_rule" "host" {
  for_each = {
    https       = { proto = "tcp", port = 443 }  # AWS APIs, ECR, S3, packages, GitHub, Docker images
    tunnel-tcp  = { proto = "tcp", port = 7844 } # Cloudflare Tunnel (HTTP/2)
    tunnel-quic = { proto = "udp", port = 7844 } # Cloudflare Tunnel (QUIC)
    supabase    = { proto = "tcp", port = 5432 } # Supabase session pooler (PostgreSQL over TLS)
  }
  security_group_id = aws_security_group.host.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = each.value.proto
  from_port         = each.value.port
  to_port           = each.value.port
  description       = each.key
}
# DNS and NTP to the VPC's link-local services are never filtered by security groups.
