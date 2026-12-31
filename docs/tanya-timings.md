# Tanya timings

When the Tanya classes read each line of the text, so the app can follow along. The result is `packages/app-data/tanya-timings.json`: line ids of [seforim_offline](https://github.com/whyredevprojects/seforim_offline) and times, no transcript text. `app-data:build` puts it in `emunas_snapshot`.

Run it again when a Tanya transcript changes or a Tanya class is added:

```sh
git clone --depth 1 https://github.com/whyredevprojects/seforim_offline ../seforim_offline
npm run tanya:timings -- --text ../seforim_offline
pip install numpy onnxruntime   # and ffmpeg
python3 scripts/tanya-timings-audio.py --text ../seforim_offline --cache ~/.cache/emunas-tanya
```

The second step downloads about 1 GB (a speech model from huggingface.co and the recordings).

1. **Which line** (`scripts/lib/line-match.ts`). The transcripts garble quoted Hebrew, so both the text and the transcript become strings of consonant sounds, and a local alignment finds the lines in the transcript. Matches below a score of 36 are dropped. Chapters come from the catalog's perek and its neighbours, because the catalog is a chapter off for some classes.
2. **When** (`scripts/tanya-timings-audio.py`). Transcript segments can be long, so a start can be seconds off. This step finds the opening words of each reading in the sound, and moves the start by a few seconds at most. 881 of 974 starts were found in the audio; the rest keep the time from the transcript.

- Classes that read fewer than five lines are left out. Most of every class is explanation, and there the mark would hardly move. That covers most of the English classes. One of them that learns two chapters gets a line in `packages/app-data/tanya-starts.json`, by hand, saying where each begins.
- `confidence` is 1 when a reading opens with the line's beginning, else 0.5. It says where to play a line from, not how sure the match is.
- `from` is for step 2 only and isn't exported.
- Compared with the transcripts, 69 of 70 random matches were right and one was unclear. Nobody has checked them by listening.
- Some readings are missed: 2 of 16 in the Yiddish pilot classes, 5 of 8 in the English ones.
