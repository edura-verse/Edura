import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_tts/flutter_tts.dart';

import '../app/icons.dart';
import '../app/theme.dart';

/// Speech, behind an interface so tests can stand in for the phone's voice.
abstract class TtsSpeaker {
  /// Speaks [text]; [onDone] runs when it ends, is stopped or fails.
  Future<void> speak(String text, VoidCallback onDone);
  Future<void> stop();
}

/// Android's own text-to-speech through flutter_tts: free, no server, as the website's Read aloud.
class FlutterTtsSpeaker implements TtsSpeaker {
  late final _tts = FlutterTts();

  @override
  Future<void> speak(String text, VoidCallback onDone) async {
    _tts
      ..setCompletionHandler(onDone)
      ..setCancelHandler(onDone)
      ..setErrorHandler((_) => onDone());
    // Urdu voice for Arabic-script text; else Pakistani, British, then American English
    // (the website's pickVoice). When none is installed the phone's default voice reads it.
    final urdu = RegExp('[؀-ۿ]').hasMatch(text);
    for (final lang in urdu ? const ['ur-PK'] : const ['en-PK', 'en-GB', 'en-US']) {
      if (await _tts.isLanguageAvailable(lang) == true) {
        await _tts.setLanguage(lang);
        break;
      }
    }
    // Android refuses more than 4,000 characters in one go.
    await _tts.speak(text.length > 3900 ? text.substring(0, 3900) : text);
  }

  @override
  Future<void> stop() async {
    await _tts.stop();
  }
}

final ttsSpeakerProvider = Provider<TtsSpeaker>((ref) => FlutterTtsSpeaker());

/// A speaker icon that reads [text] aloud; press again to stop. Stops by itself when it leaves
/// the screen.
class ReadAloudButton extends ConsumerStatefulWidget {
  const ReadAloudButton(this.text, {super.key});
  final String text;

  @override
  ConsumerState<ReadAloudButton> createState() => _ReadAloudState();
}

class _ReadAloudState extends ConsumerState<ReadAloudButton> {
  late final TtsSpeaker _speaker;
  bool _speaking = false;

  @override
  void initState() {
    super.initState();
    _speaker = ref.read(ttsSpeakerProvider);
  }

  @override
  void dispose() {
    if (_speaking) _speaker.stop();
    super.dispose();
  }

  Future<void> _toggle() async {
    if (_speaking) {
      setState(() => _speaking = false);
      await _speaker.stop();
      return;
    }
    setState(() => _speaking = true);
    try {
      await _speaker.speak(widget.text, () {
        if (mounted) setState(() => _speaking = false);
      });
    } catch (_) {
      if (mounted) setState(() => _speaking = false); // no voice on this phone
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
