// offivelle-voice: Offivelle's on-device voice for conversations (Apple silicon, macOS 14+).
//
// One process for as long as a voice conversation is open. It hears the owner with echo
// cancelling (so they can talk over an agent), notices when they've finished a thought, turns it
// into text, and speaks the agents' replies in natural voices. Everything runs on this Mac.
//
// stdin, one JSON object per line:
//   {"cmd":"prepare","dir":"…","voices":["af_heart"]}  download what's missing, load, then "ready"
//   {"cmd":"listen"} · {"cmd":"pause"}                hear the owner, or not (echo cancelling stays on)
//   {"cmd":"say","id":"…","text":"…","voice":"af_heart","speed":1.0}   queue one sentence
//   {"cmd":"hush"}                                    stop speaking now and drop the queue
//   {"cmd":"quit"}
// stdout, one JSON object per line:
//   progress {what, fraction} · ready {loadMs} · speech {state: start|end} · partial {text}
//   final {text, endpointMs, asrMs} · say {id, state: start|end} · idle · bargein · error {message, fatal}
//
// Test options: --input <wav> hears a file (in real time) instead of the microphone, --mute plays
// nothing aloud, --models <dir> overrides where the models live.
//
// --transcribe <file> --models <dir>: the words in a recording (a voice note), then exit — no
// microphone, no voices (see Transcribe.swift).
// --say <text> --voice <id> --models <dir>: one sentence aloud, then exit (see Preview.swift).

import Foundation

let args = CommandLine.arguments
func option(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

let models = ModelPaths(
  root: option("--models").map { URL(fileURLWithPath: $0) }
    ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".offivelle/models/voice"))
if let file = option("--transcribe") {
  Task { exit(await Transcribe.run(URL(fileURLWithPath: file), models: models)) }
  dispatchMain()
}
if let text = option("--say") {
  Task { exit(await Preview.run(text, voice: option("--voice") ?? "af_heart", models: models)) }
  dispatchMain()
}

let voice = VoiceApp(
  inputFile: option("--input").map { URL(fileURLWithPath: $0) },
  mute: args.contains("--mute"),
  modelsDir: option("--models").map { URL(fileURLWithPath: $0) }
)

// Commands arrive on stdin; each is handled in order. End of input ends the process.
Thread.detachNewThread {
  while let line = readLine(strippingNewline: true) {
    guard let data = line.data(using: .utf8),
      let command = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else { continue }
    voice.handle(command)
  }
  voice.handle(["cmd": "quit"])
}

dispatchMain()
