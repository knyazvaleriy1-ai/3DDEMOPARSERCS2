"""The match review (web/js/review.js): the win-chance model, move classes, trades, missed trades and the coach."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="node not available")


def run_js(code: str):
    res = subprocess.run([NODE, "--input-type=module", "-e", code], capture_output=True, text=True, check=True, cwd=ROOT)
    return json.loads(res.stdout)


# A small match built frame by frame: P players with fixed spots, alive until
# their death tick, rounds and kills given as plain lists.
DEMO = """
const { DemoData, FLAG } = await import('./cs2demo/web/js/demo.js');
function makeDemo({ rounds, kills, spots, sides, places, deaths, weapon = 'AK-47', hurts = [], bomb = [] }) {
  const rate = 64, step = 2, P = spots.length, U = 6;
  const end = Math.max(...rounds.map((r) => r.next)) + 64;
  const count = Math.floor(end / step) + 1;
  const sizes = { pos: count * P * 12, ang: count * P * 4, u8: count * P * U, money: count * P * 2 };
  let off = 0;
  const sections = Object.entries(sizes).map(([name, bytes]) => { const s = { name, offset: off, bytes }; off += bytes; return s; });
  const buf = new ArrayBuffer(off);
  const at = Object.fromEntries(sections.map((s) => [s.name, s]));
  const pos = new Float32Array(buf, at.pos.offset, count * P * 3), u8 = new Uint8Array(buf, at.u8.offset, count * P * U);
  const weapons = ['', weapon, 'Glock-18'];
  for (let f = 0; f < count; f++) {
    const tick = f * step;
    const ri = rounds.findIndex((r) => tick >= r.start && tick < r.next);
    for (let p = 0; p < P; p++) {
      const i = f * P + p;
      pos.set(spots[p], i * 3);
      const dead = deaths.some(([r, q, t]) => r === ri && q === p && tick >= t);
      let flags = FLAG.PRESENT | (sides[p] === 'CT' ? FLAG.CT : 0) | (dead ? 0 : FLAG.ALIVE);
      u8.set([dead ? 0 : 100, 100, flags, 1, 0, places[p]], i * U);
    }
  }
  const meta = {
    map: 'de_test', tickRate: rate, players: spots.map((_, p) => ({ name: `p${p}`, startSide: sides[p] })),
    rounds, kills, hurts, bomb, shots: [], blinds: [], grenades: [], effects: {}, weapons, places: ['', 'Mid', 'Long', 'Short'],
    frames: { startTick: 0, endTick: (count - 1) * step, step, count, players: P, u8Fields: ['health', 'armor', 'flags', 'weapon', 'duck', 'place'], sections },
  };
  return new DemoData(meta, buf);
}
const kill = (tick, round, attacker, victim, sides, spots, extra = {}) => ({
  tick, round, attacker, victim, assister: -1, weapon: 'ak47', headshot: false, penetrated: 0, noscope: false, smoke: false,
  blind: false, air: false, flashAssist: false, attackerSide: sides[attacker], victimSide: sides[victim], teamkill: false,
  pos: spots[victim], attackerPos: spots[attacker], place: '', ...extra });
"""


def test_win_chance_model():
    out = run_js("""
    const R = await import('./cs2demo/web/js/review.js');
    const team = (n, hp = 100, gear = 4500, kit = false) => Array.from({ length: n }, () => ({ hp, gear, kit }));
    const W = (t, ct, extra = {}) => R.winChanceT({ T: t, CT: ct, planted: false, bombLeft: 40, timeLeft: 90, ...extra });
    console.log(JSON.stringify({
      even: W(team(5), team(5)), up: W(team(5), team(4)), down: W(team(4), team(5)),
      clutch13: W(team(1), team(3)), clutch31: W(team(3), team(1)),
      eco: W(team(5, 100, 800), team(5)), lowHp: W(team(2, 20), team(2)),
      planted: W(team(2), team(2), { planted: true }), noTime: W(team(1), team(3, 100, 4500, false), { planted: true, bombLeft: 9 }),
      kit: W(team(1), team(3, 100, 4500, true), { planted: true, bombLeft: 9 }),
      clock: W(team(5), team(5), { timeLeft: 8 }), allDead: W([], team(2)), ctDead: W(team(1), []),
      acc: [R.moveAccuracy(0.5, 0.5), R.moveAccuracy(0.6, 0.4), R.moveAccuracy(0.9, 0.1)],
      price: [R.weaponPrice('AK-47'), R.weaponPrice('M4A1-S'), R.weaponPrice('Butterfly Knife')],
      plural: [R.plural(1, 'раз', 'раза', 'раз'), R.plural(3, 'раз', 'раза', 'раз'), R.plural(12, 'раз', 'раза', 'раз'), R.plural(22, 'раз', 'раза', 'раз')],
    }));
    """)
    assert 0.44 < out["even"] < 0.52
    assert 0.62 < out["up"] < 0.78 and 0.22 < out["down"] < 0.38
    assert 0.03 < out["clutch13"] < 0.12 and out["clutch31"] > 0.85
    assert 0.1 < out["eco"] < 0.3
    assert out["lowHp"] < 0.4
    assert out["planted"] > 0.65
    assert out["noTime"] > 0.95 and out["kit"] < out["noTime"]
    assert out["clock"] < 0.2
    assert out["allDead"] == 0 and out["ctDead"] == 1
    assert out["acc"][0] > 99.9 and 30 < out["acc"][1] < 45 and out["acc"][2] < 5
    assert out["price"] == [2700, 2900, 0]
    assert out["plural"] == ["раз", "раза", "раз", "раза"]


def test_review_trades_openings_and_misses():
    out = run_js(DEMO + """
    const R = await import('./cs2demo/web/js/review.js');
    // p0, p1: T; p2, p3: CT. Round 1: p0 opens on p2, p3 kills p0, p1 trades him at once.
    // Round 2: p2 kills p0 right next to p1 (same place, 300 units), nobody answers; CT win.
    const sides = ['T', 'T', 'CT', 'CT'];
    const spots = [[0, 0, 0], [300, 0, 0], [500, 0, 0], [600, 0, 0]];
    const rounds = [
      { num: 1, start: 0, freezeEnd: 100, end: 3000, next: 3200, winner: 'T', alive: { T: [0, 1], CT: [2, 3] } },
      { num: 2, start: 3200, freezeEnd: 3300, end: 6000, next: 6200, winner: 'CT', alive: { T: [0, 1], CT: [2, 3] } },
    ];
    const kills = [
      kill(1000, 0, 0, 2, sides, spots), kill(1100, 0, 3, 0, sides, spots), kill(1150, 0, 1, 3, sides, spots),
      kill(4000, 1, 2, 0, sides, spots), kill(5000, 1, 3, 1, sides, spots),
    ];
    const deaths = [[0, 2, 1000], [0, 0, 1100], [0, 3, 1150], [1, 0, 4000], [1, 1, 5000]];
    const demo = makeDemo({ rounds, kills, spots, sides, places: [1, 1, 1, 1], deaths });
    const rev = R.reviewMatch(demo);
    const pick = (m) => ({ kind: m.kind, player: m.player, round: m.roundNum, cls: m.cls, tags: m.tags, title: m.title, delta: +m.delta.toFixed(3) });
    console.log(JSON.stringify({ moves: rev.moves.map(pick), rounds: rev.rounds.map((r) => r.curve.length), reports: rev.players.map((r) => ({ acc: r.accuracy, counts: r.counts })) }));
    """)
    moves = out["moves"]
    first = moves[0]
    assert first["kind"] == "kill" and first["player"] == 0 and "открывающий" in first["tags"] and first["cls"] in ("great", "brilliant")
    death0 = next(m for m in moves if m["kind"] == "death" and m["player"] == 0 and m["round"] == 1)
    assert "разменян" in death0["tags"] and death0["cls"] in ("neutral", "inaccuracy")
    trade = next(m for m in moves if m["kind"] == "kill" and m["player"] == 1 and m["round"] == 1)
    assert "размен" in trade["tags"] and trade["delta"] > 0
    miss = [m for m in moves if m["kind"] == "miss"]
    assert [(m["player"], m["round"]) for m in miss] == [(1, 2)]
    # the untraded death in round 2 costs more than the traded one in round 1
    death0r2 = next(m for m in moves if m["kind"] == "death" and m["player"] == 0 and m["round"] == 2)
    assert death0r2["delta"] < death0["delta"]
    assert out["rounds"] == [5, 4]
    assert all(0 <= r["acc"] <= 100 for r in out["reports"] if r["acc"] is not None)


def test_review_clutch_is_brilliant_and_coach_speaks():
    out = run_js(DEMO + """
    const R = await import('./cs2demo/web/js/review.js');
    // 1v3: p0 (T) is left alone after p1 dies, then kills all three CTs.
    const sides = ['T', 'T', 'CT', 'CT', 'CT'];
    const spots = [[0, 0, 0], [2000, 0, 0], [800, 0, 0], [900, 300, 0], [1000, -300, 0]];
    const rounds = [{ num: 1, start: 0, freezeEnd: 100, end: 4000, next: 4200, winner: 'T', alive: { T: [0, 1], CT: [2, 3, 4] } }];
    const kills = [kill(1000, 0, 2, 1, sides, spots), kill(1500, 0, 0, 2, sides, spots), kill(1700, 0, 0, 3, sides, spots), kill(2600, 0, 0, 4, sides, spots)];
    const deaths = [[0, 1, 1000], [0, 2, 1500], [0, 3, 1700], [0, 4, 2600]];
    const demo = makeDemo({ rounds, kills, spots, sides, places: [1, 2, 1, 1, 1], deaths });
    const rev = R.reviewMatch(demo);
    const mine = rev.moves.filter((m) => m.player === 0);
    const last = mine[mine.length - 1];
    const moveAt = R.moveAt(rev.moves.filter((m) => m.player === 0), 0, 2650, 64);
    console.log(JSON.stringify({ last: { cls: last.cls, tags: last.tags, text: last.text }, report: rev.players[0],
      shown: moveAt && moveAt.tick, none: R.moveAt(rev.moves, 0, 3800, 64) }));
    """)
    assert out["last"]["cls"] == "brilliant"
    assert "клатч 1v3" in out["last"]["tags"] and "Клатч 1v3 выигран" in out["last"]["text"]
    assert out["report"]["counts"]["brilliant"] >= 1
    assert any("Клатч" in s for s in out["report"]["strengths"])
    assert out["shown"] == 2600 and out["none"] is None
