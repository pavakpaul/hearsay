# Third-party notices

Hearsay's own source code is under the MIT License. The built extension also contains:

| Component | License | Source |
| --- | --- | --- |
| kokoro-js | Apache-2.0 | https://github.com/hexgrad/kokoro |
| Transformers.js | Apache-2.0 | https://github.com/huggingface/transformers.js |
| ONNX Runtime Web | MIT | https://github.com/microsoft/onnxruntime |
| phonemizer.js | Apache-2.0 | https://github.com/xenova/phonemizer.js |
| eSpeak NG, compiled into phonemizer.js | GPL-3.0-or-later | https://github.com/espeak-ng/espeak-ng |

Because the built extension includes eSpeak NG, distributing it must also satisfy the GPL.

The Kokoro-82M model (Apache-2.0) is not included. It is downloaded from
https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX when the user asks for it.
