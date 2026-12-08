import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_tts/flutter_tts.dart';

import '../app/icons.dart';
import '../app/theme.dart';

/// Speech, behind an interface so tests can stand in for the phone's voice.
abstract class TtsSpeaker {
  /// Speaks [text]; [onDone] runs when it ends or fails (not when [stop] ends it: the caller knows).
  Future<void> speak(String text, VoidCallback onDone);
  Future<void> stop();
}

/// Android's own text-to-speech through flutter_tts: free, no server, as the website's Read aloud.
/// There is one voice and one handler slot, so one text at a time: starting a new one, or stopping,
/// makes any older [speak] that is still getting ready give up.
class FlutterTtsSpeaker implements TtsSpeaker {
  late final _tts = FlutterTts();
  int _turn = 0;

  @override
  Future<void> speak(String text, VoidCallback onDone) async {
    final turn = ++_turn;
    bool mine() => turn == _turn;
    // No cancel handler on purpose: stopping or replacing a text makes the engine report a cancel
    // that can arrive after the next text has started, and would reset it. The button already
    // knows when it stops a text itself.
    _tts
      ..setCompletionHandler(() => mine() ? onDone() : null)
      ..setErrorHandler((_) => mine() ? onDone() : null);
    // Urdu voice for Arabic-script text; else Pakistani, British, then American English
    // (the website's pickVoice). When none is installed the phone's default voice reads it.
    final urdu = text.runes.any((c) => c >= 0x0600 && c <= 0x06FF); // the Arabic block, which holds Urdu
    for (final lang in urdu ? const ['ur-PK'] : const ['en-PK', 'en-GB', 'en-US']) {
      final available = await _tts.isLanguageAvailable(lang) == true;
      if (!mine()) return; // stopped or replaced while looking for a voice
      if (available) {
        await _tts.setLanguage(lang);
        break;
      }
    }
    if (!mine()) return;
    // Android refuses more than 4,000 characters in one go.
    await _tts.speak(text.length > 3900 ? text.substring(0, 3900) : text);
  }

  @override
  Future<void> stop() async {
    _turn++;
    await _tts.stop();
  }
}

final ttsSpeakerProvider = Provider<TtsSpeaker>((ref) => FlutterTtsSpeaker());

/// Which Read aloud button is reading now (one voice, so one at a time): null when none.
final _readingProvider = Provider<ValueNotifier<Object?>>((ref) {
  final reading = ValueNotifier<Object?>(null);
  ref.onDispose(reading.dispose);
  return reading;
});

/// A speaker icon that reads [text] aloud; press again to stop. Starting another button's text
/// resets this one, and it stops speaking when it leaves the screen.
class ReadAloudButton extends ConsumerStatefulWidget {
  const ReadAloudButton(this.text, {super.key});
  final String text;

  @override
  ConsumerState<ReadAloudButton> createState() => _ReadAloudState();
}

class _ReadAloudState extends ConsumerState<ReadAloudButton> {
  final _me = Object();
  late final TtsSpeaker _speaker;
  late final ValueNotifier<Object?> _reading;

  bool get _speaking => identical(_reading.value, _me);

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void initState() {
    super.initState();
    _speaker = ref.read(ttsSpeakerProvider);
    _reading = ref.read(_readingProvider)..addListener(_changed);
  }

  @override
  void dispose() {
    _reading.removeListener(_changed);
    if (_speaking) _speaker.stop(); // not when another button has taken over: that voice is theirs
    super.dispose();
  }

  void _done() {
    if (_speaking) _reading.value = null;
  }

  Future<void> _toggle() async {
    if (_speaking) {
      _reading.value = null;
      await _speaker.stop();
      return;
    }
    final other = _reading.value != null;
    _reading.value = _me; // the button that was reading hears this and resets
    try {
      if (other) await _speaker.stop();
      if (!mounted || !_speaking) return; // gone, or stopped, while the old voice was stopping
      await _speaker.speak(widget.text, _done);
    } catch (_) {
      _done(); // no voice on this phone
    }
  }

  @override
  Widget build(BuildContext context) => widget.text.trim().isEmpty
      ? const SizedBox.shrink()
      : IconButton(
          tooltip: _speaking ? 'Stop reading' : 'Read aloud',
          visualDensity: VisualDensity.compact,
          onPressed: _toggle,
          icon: EduIcon('volume', size: 18, color: _speaking ? Edu.primary : Edu.muted),
        );
}
