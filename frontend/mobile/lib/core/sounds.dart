import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Short interface sounds (assets/sounds, CC0), the same files and names as the website's.
/// On unless this phone turned them off in Profile. Off until [load] runs, so tests stay silent.
class Sounds {
  static const _key = 'sounds';
  static const _volume = 0.35;
  static SharedPreferences? _prefs;
  static bool _on = false;
  static final _players = <String, AudioPlayer>{};

  static Future<void> load() async {
    _prefs = await SharedPreferences.getInstance();
    _on = _prefs!.getBool(_key) ?? true;
  }

  static bool get on => _on;

  static Future<void> setOn(bool value) async {
    _on = value;
    await _prefs?.setBool(_key, value);
    if (value) play('toggle-on');
  }

  /// press, toggle-on, toggle-off, success, error, notification, receive, achievement.
  /// Never throws: a missing audio device must not break a screen.
  static void play(String name) {
    if (!_on) return;
    try {
      final p = _players.putIfAbsent(name, () {
        final p = AudioPlayer()..setVolume(_volume).ignore();
        p.setPlayerMode(PlayerMode.lowLatency).ignore();
        return p;
      });
      p.stop().then((_) => p.play(AssetSource('sounds/$name.mp3'))).ignore();
    } catch (_) {}
  }
}

/// A tick on every tap of a button, list row or tab, and an on/off sound on switches and check
/// boxes, for the whole app from one place: it asks what was tapped through the accessibility
/// (semantics) data the widgets already carry. Plain InkWells without button semantics stay silent.
class TapSounds extends StatefulWidget {
  const TapSounds({super.key, required this.child});
  final Widget child;

  @override
  State<TapSounds> createState() => _TapSoundsState();
}

class _TapSoundsState extends State<TapSounds> {
  Offset? _down;

  @override
  Widget build(BuildContext context) => Listener(
    behavior: HitTestBehavior.translucent,
    onPointerDown: (e) => _down = e.position,
    onPointerUp: (e) {
      final from = _down;
      _down = null;
      if (from == null || (e.position - from).distance > kTouchSlop) return; // a scroll or drag
      final sound = _soundAt(e.position, e.viewId);
      if (sound != null) Sounds.play(sound);
    },
    child: widget.child,
  );
}

String? _soundAt(Offset position, int viewId) {
  final result = HitTestResult();
  WidgetsBinding.instance.hitTestInView(result, position, viewId);
  for (final entry in result.path) {
    final target = entry.target;
    if (target is! SemanticsAnnotationsMixin) continue;
    final p = target.properties;
    if (p.enabled == false) return null;
    // State before the tap: the widget rebuilds with the new value on the next frame.
    final state = p.toggled ?? p.checked;
    if (state != null) return state ? 'toggle-off' : 'toggle-on';
    if (p.button == true) return 'press';
  }
  return null;
}
