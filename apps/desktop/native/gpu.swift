// offivelle-gpu — how much memory local AI may use on this Mac's GPU, for the device check.
// Prints one line of JSON. Node can't ask Metal directly; this tiny tool can.
import Foundation
import Metal

let device = MTLCreateSystemDefaultDevice()
let info: [String: Any] = [
  "name": device?.name ?? "",
  "recommendedMaxWorkingSetSize": device?.recommendedMaxWorkingSetSize ?? 0,
  "hasUnifiedMemory": device?.hasUnifiedMemory ?? false,
]
if let data = try? JSONSerialization.data(withJSONObject: info), let line = String(data: data, encoding: .utf8) {
  print(line)
}
