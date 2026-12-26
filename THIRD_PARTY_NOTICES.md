# Third-party notices

Hearsay's own source code is under the MIT License. The built extension also contains:

| Component | License | Source |
| --- | --- | --- |
| kokoro-js | Apache-2.0 | https://github.com/hexgrad/kokoro |
| Transformers.js | Apache-2.0 | https://github.com/huggingface/transformers.js |
| ONNX Runtime Web | MIT | https://github.com/microsoft/onnxruntime |
| phonemizer.js | Apache-2.0 | https://github.com/xenova/phonemizer.js |
| eSpeak NG, compiled into phonemizer.js and espeak-ng-emscripten | GPL-3.0-or-later | https://github.com/espeak-ng/espeak-ng |
| espeak-ng-emscripten | GPL-3.0 | https://github.com/echogarden-project/espeak-ng-emscripten |
| lamejs (MP3 encoder) | LGPL-3.0 | https://github.com/shijinyu/lamejs |
| pinyin-pro | MIT | https://github.com/zh-lx/pinyin-pro |
| kuromoji.js (sglkc's fork) | Apache-2.0 | https://github.com/sglkc/kuromoji.js |

The pronunciation rules in `src/g2p` are adapted from [misaki](https://github.com/hexgrad/misaki)
(Apache-2.0), and through it from [cutlet](https://github.com/polm/cutlet) (MIT, Paul O'Leary McCann)
and [pinyin-to-ipa](https://github.com/stefantaubert/pinyin-to-ipa) (MIT, Stefan Taubert).

Because the built extension includes eSpeak NG, distributing it must also satisfy the GPL.

The Japanese dictionary (mecab-ipadic, with its own permissive license from NAIST and ICOT) is not
included either. It is downloaded from the kuromoji.js package on jsDelivr when the user chooses Japanese.

The Kokoro-82M model (Apache-2.0) is not included. It is downloaded from
https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX when the user asks for it.
