// Formatting in the website's style (frontend/web/lib/format.ts and the dashboard page).

/// A number the API may send as a JSON number or, for Postgres bigint, as a string.
num n(Object? v) => v is num ? v : num.tryParse('$v') ?? 0;

String _group(int whole) => whole.toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');

/// Money arrives in paisa (minor units): 84250000 -> "PKR 842,500", 1250 -> "PKR 12.5".
String pkr(Object? minor) {
  final m = n(minor).round();
  final whole = m.abs() ~/ 100;
  final paisa = m.abs() % 100;
  final frac = paisa == 0 ? '' : '.${paisa.toString().padLeft(2, '0').replaceAll(RegExp(r'0$'), '')}';
  return '${m < 0 ? '-' : ''}PKR ${_group(whole)}$frac';
}

const _days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _monthsLong = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/// "Wednesday, 2 Dec 2026".
String longDate(DateTime d) => '${_days[d.weekday - 1]}, ${d.day} ${_months[d.month - 1]} ${d.year}';

/// "2026-12-02" -> "2 Dec 2026". Date-only strings are shown as written, never shifted by time zone.
String fmtDate(String? iso) {
  final p = (iso ?? '').split('-');
  if (p.length < 3) return '—';
  return '${int.parse(p[2].substring(0, 2))} ${_months[int.parse(p[1]) - 1]} ${p[0]}';
}

/// "2026-12-02" -> "2 Dec".
String dayMonth(String iso) => fmtDate(iso).split(' ').take(2).join(' ');

/// "2026-07" -> "Jul" (or "July" when [long]).
String monthName(String ym, {bool long = false}) {
  final i = int.parse(ym.split('-')[1]) - 1;
  return long ? _monthsLong[i] : _months[i];
}

/// "24 minutes ago", "Yesterday", or a date.
String ago(String iso, {DateTime? now}) {
  final at = DateTime.tryParse(iso);
  if (at == null) return fmtDate(iso);
  final min = ((now ?? DateTime.now()).difference(at).inSeconds / 60).round();
  if (min < 1) return 'Just now';
  if (min < 60) return '$min minute${min == 1 ? '' : 's'} ago';
  final h = (min / 60).round();
  if (h < 24) return '$h hour${h == 1 ? '' : 's'} ago';
  return h < 48 ? 'Yesterday' : fmtDate(iso.substring(0, 10));
}

/// "finance.voucher.create" -> "Voucher created".
String actionLabel(String action) {
  const past = {
    'create': 'created',
    'update': 'updated',
    'delete': 'removed',
    'archive': 'archived',
    'restore': 'restored',
    'publish': 'published',
  };
  final parts = action.split('.');
  final verb = parts.last;
  final noun = parts.length > 1 ? parts[parts.length - 2].replaceAll('_', ' ') : '';
  final text = '$noun ${past[verb] ?? verb.replaceAll('_', ' ')}'.trim();
  return text.isEmpty ? text : text[0].toUpperCase() + text.substring(1);
}

/// "3 classes", "1 class".
String plural(int count, String one, [String? many]) => '$count ${count == 1 ? one : many ?? '${one}s'}';
