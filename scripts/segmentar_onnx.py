"""segmentar_onnx: turns a folder of frames (f-000001.jpg ...) into person masks (m-000001.png ...).

8-bit gray, white = person. Written from the public onnxruntime / numpy / Pillow APIs. Two models:
- MODNet (.onnx, Apache-2.0): a portrait matte, the default on Windows and the Mac fallback.
- MediaPipe selfie segmenter (.tflite, Apache-2.0): the last resort; rougher on hair.

Usage: python segmentar_onnx.py --modelo FILE --frames DIR --masks DIR [--lado 512]
Prints "n/total" per frame. The packages are installed only by `pnpm run recorte:preparar`, after the person says yes.
"""

import argparse
import os
import sys


def fail(message):
    sys.stderr.write(message + "\n")
    sys.exit(1)


def frames_in(folder):
    names = sorted(n for n in os.listdir(folder) if n.startswith("f-") and n.endswith(".jpg"))
    if not names:
        fail("no hay cuadros para recortar")
    return names


def mask_name(frame_name):
    return "m-" + frame_name[2:-4] + ".png"


def run_modnet(args, names):
    import numpy as np
    import onnxruntime as ort
    from PIL import Image

    providers = [p for p in ("CoreMLExecutionProvider", "CPUExecutionProvider") if p in ort.get_available_providers()]
    session = ort.InferenceSession(args.modelo, providers=providers or None)
    input_name = session.get_inputs()[0].name
    for k, name in enumerate(names):
        image = Image.open(os.path.join(args.frames, name)).convert("RGB")
        w, h = image.size
        # MODNet wants sides that are multiples of 32, with the short side near --lado.
        scale = args.lado / min(w, h)
        rw = max(32, int(round(w * scale / 32)) * 32)
        rh = max(32, int(round(h * scale / 32)) * 32)
        x = np.asarray(image.resize((rw, rh), Image.BILINEAR), dtype=np.float32)
        x = (x - 127.5) / 127.5
        x = np.transpose(x, (2, 0, 1))[None, ...]
        matte = session.run(None, {input_name: x})[0][0][0]
        out = Image.fromarray(np.clip(matte * 255.0, 0, 255).astype(np.uint8), mode="L")
        out.save(os.path.join(args.masks, mask_name(name)))
        print(f"{k + 1}/{len(names)}", flush=True)


def run_mediapipe(args, names):
    import mediapipe as mp
    import numpy as np
    from PIL import Image

    options = mp.tasks.vision.ImageSegmenterOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=args.modelo),
        output_confidence_masks=True,
    )
    with mp.tasks.vision.ImageSegmenter.create_from_options(options) as segmenter:
        for k, name in enumerate(names):
            rgb = np.asarray(Image.open(os.path.join(args.frames, name)).convert("RGB"))
            result = segmenter.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
            conf = result.confidence_masks[-1].numpy_view()
            out = Image.fromarray(np.clip(conf * 255.0, 0, 255).astype(np.uint8), mode="L")
            out.save(os.path.join(args.masks, mask_name(name)))
            print(f"{k + 1}/{len(names)}", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--modelo", required=True)
    parser.add_argument("--frames", required=True)
    parser.add_argument("--masks", required=True)
    parser.add_argument("--lado", type=int, default=512)
    args = parser.parse_args()
    if not os.path.isfile(args.modelo):
        fail("no encuentro el modelo de recorte; corre pnpm run recorte:preparar")
    os.makedirs(args.masks, exist_ok=True)
    names = frames_in(args.frames)
    try:
        if args.modelo.endswith(".tflite"):
            run_mediapipe(args, names)
        else:
            run_modnet(args, names)
    except ImportError:
        fail("faltan los programas de Python del recorte; corre pnpm run recorte:preparar")


if __name__ == "__main__":
    main()
