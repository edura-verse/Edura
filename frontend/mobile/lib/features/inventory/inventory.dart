// os-s8: Inventory and assets on the phone.
//
// Three things the spec puts on the phone: find an asset by its label (type or paste the tag, or
// the address its QR holds) and view / assign / return it; My Assets (what the signed-in staff
// member holds); and a stock count (the counted quantity per item at one place). Receiving,
// issuing and transferring stock, purchase orders and reports stay on the website. Scanning with
// the camera needs a QR-scanner package the app does not have yet, so the label's code is typed or
// pasted for now.
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/icons.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/format.dart';
import '../../core/widgets.dart';
import '../auth/session.dart';
import '../fees/fees.dart' show Json;
import '../results/leaderboard.dart' show rowsOf;

const _status = {
  'in_store': ('In store', Tone.ok),
  'assigned': ('Assigned', Tone.info),
  'under_maintenance': ('Under maintenance', Tone.warn),
  'disposed': ('Disposed', Tone.neutral),
};
StatusPill _pill(Object? s) {
  final (label, tone) = _status[s] ?? ('$s', Tone.neutral);
  return StatusPill(label, tone: tone);
}

const _kinds = {'staff': 'Staff member', 'room': 'Room', 'class': 'Class'};

/// One retry-safe key per opened form (the backend stores it with the write).
String _key() => 'm-${DateTime.now().microsecondsSinceEpoch}-${Random().nextInt(1 << 30)}';

String _day(Object? v) => v == null ? '—' : fmtDate('$v'.length >= 10 ? '$v'.substring(0, 10) : '$v');

// ── My Assets ───────────────────────────────────────────────────────────────

final myAssetsProvider = FutureProvider.autoDispose<List<Json>>(
  (ref) async => rowsOf((await ref.read(dioProvider).get<Object?>('/inventory/my-assets')).data),
);

class MyAssetsScreen extends ConsumerWidget {
  const MyAssetsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => LoadedPage(
    value: ref.watch(myAssetsProvider),
    reload: () => ref.invalidate(myAssetsProvider),
    title: 'My Assets',
    sub: 'Equipment the organization has given to you. Hand it back to the store keeper when you are done.',
    content: (List<Json> assets) => [
      if (assets.isEmpty)
        const EmptyView(
          icon: 'print',
          title: 'Nothing assigned to you',
          message: 'Equipment given to you appears here with its tag.',
        )
      else
        Card(
          child: DividedColumn(
            children: [
              for (final a in assets)
                InfoRow(
                  title: '${a['tagNo']} · ${a['item']}',
                  subtitle: [
                    if (a['serialNo'] != null) 'Serial ${a['serialNo']}',
                    'Since ${_day(a['assignedAt'])}',
                  ].join(' · '),
                  trailing: _pill(a['status']),
                ),
            ],
          ),
        ),
    ],
  );
}

// ── Find an asset by its label, then view / assign / return ─────────────────

class ScanAssetScreen extends ConsumerStatefulWidget {
  const ScanAssetScreen({super.key, this.code});
  final String? code;

  @override
  ConsumerState<ScanAssetScreen> createState() => _ScanState();
}

class _ScanState extends ConsumerState<ScanAssetScreen> {
  final _code = TextEditingController();
  Json? _asset;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    final c = widget.code;
    if (c != null && c.isNotEmpty) {
      _code.text = c;
      WidgetsBinding.instance.addPostFrameCallback((_) => _find());
    }
  }

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _find() async {
    final code = _code.text.trim();
    if (code.length < 3) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await ref
          .read(dioProvider)
          .get<Object?>('/inventory/assets/scan', queryParameters: {'code': code});
      if (mounted) setState(() => _asset = Map<String, dynamic>.from(r.data as Map));
    } on DioException catch (e) {
      if (mounted) {
        setState(() {
          _asset = null;
          _error = friendlyError(e);
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reload() async {
    final id = _asset?['id'];
    if (id == null) return;
    try {
      final r = await ref.read(dioProvider).get<Object?>('/inventory/assets/$id');
      if (mounted) setState(() => _asset = Map<String, dynamic>.from(r.data as Map));
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    }
  }

  Future<void> _assign() async {
    final done = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _AssignSheet(assetId: '${_asset!['id']}'),
    );
    if (done == true) await _reload();
  }

  Future<void> _return() async {
    final done = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _ReturnSheet(assetId: '${_asset!['id']}'),
    );
    if (done == true) await _reload();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final can = ref.watch(sessionProvider).value?.can('inventory:manage') ?? false;
    final a = _asset;
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
      children: [
        Text('Find an asset', style: t.headlineSmall),
        const SizedBox(height: 4),
        Text(
          'Type the tag printed on the label (for example LAP-000012), or paste the address its QR code holds.',
          style: t.bodyMedium?.copyWith(color: Edu.muted),
        ),
        const SizedBox(height: 16),
        TextField(
          controller: _code,
          autocorrect: false,
          textInputAction: TextInputAction.search,
          onSubmitted: (_) => _find(),
          decoration: const InputDecoration(labelText: 'Asset tag or label address'),
        ),
        const SizedBox(height: 12),
        FilledButton(onPressed: _busy ? null : _find, child: Text(_busy ? 'Looking…' : 'Find asset')),
        if (_error != null) ...[
          const SizedBox(height: 12),
          Text(_error!, style: const TextStyle(color: Edu.danger)),
        ],
        if (a != null) ...[const SizedBox(height: 16), _detail(a, can)],
      ],
    );
  }

  Widget _detail(Json a, bool can) {
    final dep = a['depreciation'] is Map ? Map<String, dynamic>.from(a['depreciation'] as Map) : null;
    final status = a['status'];
    return SectionCard(
      title: '${a['tagNo']} · ${a['item']}',
      subtitle: [
        if (a['serialNo'] != null) 'Serial ${a['serialNo']}',
        if (a['location'] != null) '${a['location']}',
      ].join(' · '),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Align(alignment: Alignment.centerLeft, child: _pill(status)),
          const SizedBox(height: 12),
          DividedColumn(
            children: [
              InfoRow(
                title: 'Held by',
                subtitle: a['assignee'] == null ? 'Nobody (in the store)' : '${a['assignee']}',
              ),
              InfoRow(
                title: 'Bought',
                subtitle: '${_day(a['purchaseDate'])} for ${pkr(a['purchaseCostMinor'])}',
              ),
              if (dep != null) InfoRow(title: 'Value today', subtitle: pkr(dep['bookValueMinor'])),
            ],
          ),
          if (can && status != 'disposed') ...[
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (status == 'in_store')
                  OutlinedButton.icon(
                    onPressed: _assign,
                    icon: const EduIcon('plus', size: 16, color: Edu.primary),
                    label: const Text('Assign'),
                  ),
                if (status == 'assigned') OutlinedButton(onPressed: _return, child: const Text('Take back')),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// Pick who gets the asset (a staff member, a room or a class), then Assign.
class _AssignSheet extends ConsumerStatefulWidget {
  const _AssignSheet({required this.assetId});
  final String assetId;

  @override
  ConsumerState<_AssignSheet> createState() => _AssignState();
}

class _AssignState extends ConsumerState<_AssignSheet> {
  String _kind = 'staff';
  List<Json>? _who;
  String? _toId;
  String? _error;
  bool _busy = false;
  final _note = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _who = null;
      _toId = null;
      _error = null;
    });
    try {
      final r = await ref
          .read(dioProvider)
          .get<Object?>('/inventory/holders', queryParameters: {'kind': _kind});
      if (mounted) setState(() => _who = rowsOf(r.data));
    } on DioException catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    }
  }

  Future<void> _save() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final note = _note.text.trim();
      await ref
          .read(dioProvider)
          .post<void>(
            '/inventory/assets/${widget.assetId}/assign',
            data: {'toKind': _kind, 'toId': _toId, if (note.isNotEmpty) 'note': note},
          );
      if (mounted) Navigator.of(context).pop(true);
    } on DioException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = friendlyError(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Assign this asset', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            children: [
              for (final e in _kinds.entries)
                ChoiceChip(
                  label: Text(e.value),
                  selected: _kind == e.key,
                  onSelected: (_) {
                    setState(() => _kind = e.key);
                    _load();
                  },
                ),
            ],
          ),
          const SizedBox(height: 12),
          if (_who == null && _error == null)
            const LoadingView()
          else if (_who != null)
            DropdownButtonFormField<String>(
              key: ValueKey(_kind),
              isExpanded: true,
              decoration: InputDecoration(labelText: _kinds[_kind]),
              items: [
                for (final w in _who!) DropdownMenuItem(value: '${w['id']}', child: Text('${w['name']}')),
              ],
              onChanged: (v) => setState(() => _toId = v),
            ),
          const SizedBox(height: 8),
          TextField(
            controller: _note,
            maxLength: 300,
            decoration: const InputDecoration(labelText: 'Note (optional)'),
          ),
          if (_error != null) Text(_error!, style: const TextStyle(color: Edu.danger)),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: _busy || _toId == null ? null : _save,
            child: Text(_busy ? 'Working…' : 'Assign'),
          ),
        ],
      ),
    ),
  );
}

/// Take an asset back: its condition and an optional note.
class _ReturnSheet extends ConsumerStatefulWidget {
  const _ReturnSheet({required this.assetId});
  final String assetId;

  @override
  ConsumerState<_ReturnSheet> createState() => _ReturnState();
}

class _ReturnState extends ConsumerState<_ReturnSheet> {
  String _condition = 'good';
  String? _error;
  bool _busy = false;
  final _note = TextEditingController();

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final note = _note.text.trim();
      await ref
          .read(dioProvider)
          .post<void>(
            '/inventory/assets/${widget.assetId}/return',
            data: {'condition': _condition, if (note.isNotEmpty) 'note': note},
          );
      if (mounted) Navigator.of(context).pop(true);
    } on DioException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = friendlyError(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Take this asset back', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            children: [
              for (final c in const ['good', 'fair', 'damaged'])
                ChoiceChip(
                  label: Text(c[0].toUpperCase() + c.substring(1)),
                  selected: _condition == c,
                  onSelected: (_) => setState(() => _condition = c),
                ),
            ],
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _note,
            maxLength: 300,
            decoration: const InputDecoration(labelText: 'Note (optional)'),
          ),
          if (_error != null) Text(_error!, style: const TextStyle(color: Edu.danger)),
          const SizedBox(height: 12),
          FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'Working…' : 'Take back')),
        ],
      ),
    ),
  );
}

// ── Stock count ─────────────────────────────────────────────────────────────

final _placesProvider = FutureProvider.autoDispose<List<Json>>(
  (ref) async => rowsOf((await ref.read(dioProvider).get<Object?>('/inventory/locations')).data),
);

final _levelsProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, place) async {
  final r = await ref
      .read(dioProvider)
      .get<Object?>('/inventory/stock', queryParameters: {'locationId': place, 'pageSize': 200});
  final d = r.data;
  return rowsOf(d is Map ? d['rows'] : d);
});

/// Pick a place, type what is on the shelf for each item, Book the count. The backend turns each
/// difference into a count adjustment; items left blank are not touched.
class StockCountScreen extends ConsumerStatefulWidget {
  const StockCountScreen({super.key});

  @override
  ConsumerState<StockCountScreen> createState() => _CountState();
}

class _CountState extends ConsumerState<StockCountScreen> {
  String? _place;
  final _typed = <String, TextEditingController>{};
  // One key per opened count: a retry after a dropped connection is not booked twice.
  String _idem = _key();
  String? _error;
  String? _done;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in _typed.values) {
      c.dispose();
    }
    super.dispose();
  }

  TextEditingController _field(String itemId) => _typed.putIfAbsent(itemId, TextEditingController.new);

  Future<void> _book() async {
    final lines = <Json>[];
    for (final e in _typed.entries) {
      final txt = e.value.text.trim();
      if (txt.isEmpty) continue;
      final q = int.tryParse(txt);
      if (q == null || q < 0) {
        setState(() => _error = 'Counted quantities must be whole numbers, zero or more.');
        return;
      }
      lines.add({'itemId': e.key, 'countedQty': q});
    }
    if (lines.isEmpty) {
      setState(() => _error = 'Type the counted quantity for at least one item.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _done = null;
    });
    try {
      await ref
          .read(dioProvider)
          .post<Object?>(
            '/inventory/stock-counts',
            data: {'locationId': _place, 'lines': lines, 'idempotencyKey': _idem},
          );
      if (!mounted) return;
      for (final c in _typed.values) {
        c.clear();
      }
      ref.invalidate(_levelsProvider(_place!));
      setState(() {
        _busy = false;
        _idem = _key();
        _done = 'Count booked for ${lines.length} item${lines.length == 1 ? '' : 's'}.';
      });
    } on DioException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = friendlyError(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final places = ref.watch(_placesProvider);
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 96),
      children: [
        Text('Stock count', style: t.headlineSmall),
        const SizedBox(height: 4),
        Text(
          'Count what is on the shelf and type it in. Leave an item blank to skip it.',
          style: t.bodyMedium?.copyWith(color: Edu.muted),
        ),
        const SizedBox(height: 16),
        switch (places) {
          AsyncData(:final value) when value.isEmpty => const Text(
            'No store locations yet. Add one on the website first.',
            style: TextStyle(color: Edu.muted),
          ),
          AsyncData(:final value) => DropdownButtonFormField<String>(
            isExpanded: true,
            initialValue: _place,
            decoration: const InputDecoration(labelText: 'Place'),
            items: [
              for (final p in value) DropdownMenuItem(value: '${p['id']}', child: Text('${p['name']}')),
            ],
            onChanged: (v) => setState(() {
              _place = v;
              _error = null;
              _done = null;
              for (final c in _typed.values) {
                c.dispose();
              }
              _typed.clear();
              _idem = _key();
            }),
          ),
          AsyncError(:final error) => Text(friendlyError(error), style: const TextStyle(color: Edu.danger)),
          _ => const LoadingView(),
        },
        if (_place != null) ...[
          const SizedBox(height: 16),
          switch (ref.watch(_levelsProvider(_place!))) {
            AsyncData(:final value) when value.isEmpty => const Text(
              'Nothing is stocked here yet.',
              style: TextStyle(color: Edu.muted),
            ),
            AsyncData(:final value) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Card(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                    child: DividedColumn(
                      children: [
                        for (final r in value)
                          Row(
                            children: [
                              Expanded(
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(vertical: 10),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        '${r['item']}',
                                        style: const TextStyle(fontWeight: FontWeight.w500),
                                      ),
                                      Text('On the books: ${r['qty']} ${r['unit']}', style: t.bodySmall),
                                    ],
                                  ),
                                ),
                              ),
                              SizedBox(
                                width: 96,
                                child: TextField(
                                  key: Key('count-${r['itemId']}'),
                                  controller: _field('${r['itemId']}'),
                                  keyboardType: TextInputType.number,
                                  decoration: const InputDecoration(labelText: 'Counted'),
                                ),
                              ),
                            ],
                          ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                FilledButton(onPressed: _busy ? null : _book, child: Text(_busy ? 'Working…' : 'Book count')),
              ],
            ),
            AsyncError(:final error) => Text(friendlyError(error), style: const TextStyle(color: Edu.danger)),
            _ => const LoadingView(),
          },
        ],
        if (_error != null) ...[
          const SizedBox(height: 12),
          Text(_error!, style: const TextStyle(color: Edu.danger)),
        ],
        if (_done != null) ...[
          const SizedBox(height: 12),
          Text(_done!, style: const TextStyle(color: Edu.primary)),
        ],
      ],
    );
  }
}
