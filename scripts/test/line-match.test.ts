import assert from "node:assert/strict";
import { test } from "node:test";
import { matchLine, soundsOfSpeech, soundsOfText, speechOf } from "../lib/line-match.js";
import { perekNumbers } from "../tanya-timings.js";

const LINE = "כְּמָשָׁל הַבֵּן הַנִּמְשָׁךְ מִמּוֹחַ הָאָב";

test("a text and its spellings by ear give nearly the same sounds", () => {
  assert.equal(soundsOfText("בָּרָאתָ צַדִּיקִים [אבות]"), "BRsCDKM");
  assert.equal(soundsOfSpeech("barusu tzadikim"), "BRsCDKM");
  assert.equal(soundsOfSpeech("צדיקים"), "CDKM");
});

test("finds a garbled reading, and its time", () => {
  const speech = speechOf([
    [0, 10, "און דאס איז געווען א גרויסע זאך"],
    [10, 14, "כמשה הבן הנמשך ממוח האב"],
    [14, 20, "so this is what he says"],
  ]);
  const [m, ...rest] = matchLine(soundsOfText(LINE), speech.sounds, 30);
  assert.ok(m);
  assert.equal(rest.length, 0);
  assert.ok(speech.times[m.start]! >= 10 && speech.times[m.end - 1]! <= 14);
});

test("finds each repeat once, and nothing in other speech", () => {
  const twice = soundsOfSpeech("כמשל הבן הנמשך ממוח האב און נאכאמאל כמשל הבן הנמשך ממוח האב");
  assert.equal(matchLine(soundsOfText(LINE), twice, 30).length, 2);
  assert.equal(matchLine(soundsOfText(LINE), soundsOfSpeech("we should expect a renewal in learning"), 30).length, 0);
});

test("reads the catalog's chapter numbers", () => {
  assert.deepEqual(perekNumbers('י"ז וי"ח'), [17, 18]);
  assert.deepEqual(perekNumbers("ו-ז"), [6, 7]);
  assert.deepEqual(perekNumbers("הקדמה"), [0]);
  assert.deepEqual(perekNumbers(null), []);
});
