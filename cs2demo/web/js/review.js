// Match review, the way a chess engine reviews a game. A model of the
// round's win chances (players alive and their health, their equipment, the
// bomb and the clock) scores every kill, death, plant and defuse by how much
// it moved the team's chances, and classes it like a chess move: brilliant,
// great, best, good, inaccuracy, mistake, blunder, miss. Deaths are judged by
// what could have been done about them (traded? up a man? any damage on the
// killer?), not by the swing alone: a lost duel isn't a blunder by itself.
// A coach explains every move and sums up what a player does well and what
// costs their team rounds.
import { FLAG } from './demo.js';
import { weaponName } from './util.js';

export const ROUND_SECONDS = 115;
const BOMB_SECONDS = 40;
const TRADE_SECONDS = 4;
const TRADE_RANGE = 800; // units: a teammate this close could have traded

export const CLASSES = {
  brilliant: { icon: '!!', label: 'Бриллиантовый', color: '#1baca6' },
  great: { icon: '!', label: 'Отличный', color: '#5c8bb0' },
  best: { icon: '★', label: 'Лучший', color: '#81b64c' },
  good: { icon: '✓', label: 'Хороший', color: '#95b776' },
  neutral: { icon: '·', label: 'Без последствий', color: '#8b93a1' },
  inaccuracy: { icon: '?!', label: 'Неточность', color: '#f7c045' },
  mistake: { icon: '?', label: 'Ошибка', color: '#e58f2a' },
  blunder: { icon: '??', label: 'Зевок', color: '#ca3431' },
  miss: { icon: '✕', label: 'Упущение', color: '#ff7769' },
};
/** Classes counted in a player's report, best to worst. */
export const COUNTED = ['brilliant', 'great', 'best', 'good', 'inaccuracy', 'mistake', 'blunder', 'miss'];
/** Classes worth stopping at when stepping through a match (and marked on the timeline). */
export const KEY_CLASSES = new Set(['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder', 'miss']);

// -- equipment ------------------------------------------------------------------------

const PRICES = {
  ak47: 2700, m4a4: 3100, m4a1s: 2900, awp: 4750, galilar: 1800, famas: 2050, sg553: 3000, aug: 3300,
  ssg08: 1700, g3sg1: 5000, scar20: 5000, mp9: 1250, mac10: 1050, mp7: 1500, mp5sd: 1500, ump45: 1200,
  p90: 2350, ppbizon: 1300, nova: 1050, xm1014: 2000, sawedoff: 1100, mag7: 1300, m249: 5200, negev: 1700,
  deserteagle: 700, r8revolver: 600, r8: 600, dualberettas: 300, fiveseven: 500, tec9: 500, cz75auto: 500,
  p250: 300, glock18: 200, usps: 200, p2000: 200, zeusx27: 200,
};

/** Price of a weapon by its display name ('AK-47', 'M4A1-S'...); 0 for knives, grenades, the bomb. */
export function weaponPrice(name) {
  return PRICES[String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '')] ?? 0;
}

const frameOf = (demo, tick) => Math.min(demo.count - 1, Math.max(0, Math.floor((tick - demo.startTick) / demo.step)));

/** Per round and player: the dearest weapon held so far in the round, frame by frame. */
function roundGear(demo, ri) {
  const cache = demo._gear || (demo._gear = new Map());
  let g = cache.get(ri);
  if (g) return g;
  const r = demo.rounds[ri];
  const f0 = frameOf(demo, r.start), f1 = frameOf(demo, r.next ?? r.end);
  const prices = demo.weapons.map(weaponPrice);
  const { P, U } = demo;
  const best = [], weapon = [];
  for (let p = 0; p < P; p++) {
    const b = new Uint16Array(f1 - f0 + 1), w = new Uint8Array(f1 - f0 + 1);
    let run = 0, idx = 0;
    for (let f = f0; f <= f1; f++) {
      const u = (f * P + p) * U;
      if (demo.u8[u + 2] & FLAG.ALIVE) {
        const v = prices[demo.u8[u + 3]] || 0;
        if (v > run) { run = v; idx = demo.u8[u + 3]; }
      }
      b[f - f0] = run;
      w[f - f0] = idx;
    }
    best.push(b);
    weapon.push(w);
  }
  g = { f0, f1, best, weapon };
  cache.set(ri, g);
  return g;
}

function gearAt(demo, ri, p, tick, st) {
  const g = roundGear(demo, ri);
  const i = Math.min(g.f1, Math.max(g.f0, frameOf(demo, tick))) - g.f0;
  const armor = st.armor > 0 ? (st.helmet ? 1000 : 650) : 0;
  return Math.max(200, g.best[p][i]) + armor;
}

/** The dearest weapon ``p`` held in round ``ri`` up to ``tick`` (display name). */
function bestWeapon(demo, ri, p, tick) {
  const g = roundGear(demo, ri);
  const i = Math.min(g.f1, Math.max(g.f0, frameOf(demo, tick))) - g.f0;
  return demo.weapons[g.weapon[p][i]] || '';
}

// -- the model ------------------------------------------------------------------------

const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/**
 * Chance that T wins the round from a situation {T: [{hp, gear}], CT: [{hp,
 * gear, kit}], planted, bombLeft (s), timeLeft (s)}. Common-sense numbers
 * rather than a fit: a man up early ~70 %, 1v3 ~7 %, an eco against rifles
 * ~20 %, T after the plant ~70 % with even numbers, no time to defuse 98 %.
 */
export function winChanceT(s) {
  const nT = s.T.length, nCT = s.CT.length;
  const need = (s.CT.some((p) => p.kit) ? 5 : 10) + 2; // s to reach and defuse
  if (s.planted) {
    if (s.bombLeft <= 0 || nCT === 0) return 1;
    if (s.bombLeft < need) return 0.98;
    if (nT === 0) return 0.03;
  } else {
    if (nT === 0 || s.timeLeft <= 0) return 0;
    if (nCT === 0) return 1;
  }
  const eff = (list) => list.reduce((a, p) => a + 0.4 + (0.6 * Math.min(100, Math.max(0, p.hp))) / 100, 0);
  const eT = eff(s.T), eCT = eff(s.CT);
  let x = (1.8 * (eT - eCT)) / Math.sqrt(Math.max(0.5, (eT + eCT) / 2)) - 0.1;
  const avgGear = (list) => list.reduce((a, p) => a + p.gear, 0) / Math.max(1, list.length);
  if (nT && nCT) x += 0.9 * Math.log((avgGear(s.T) + 500) / (avgGear(s.CT) + 500));
  if (s.planted) {
    x += 1.0;
    if (s.bombLeft < need + 8) x += (2.5 * (need + 8 - s.bombLeft)) / 8;
  } else if (s.timeLeft < 25) {
    x -= (3 * (25 - s.timeLeft)) / 25;
  }
  return sigmoid(x);
}

/** Round-level facts the model needs: sides, plant / defuse ticks. */
function roundInfo(demo, ri) {
  const r = demo.rounds[ri];
  const side = new Map();
  const scratch = demo.state(0, r.freezeEnd);
  if (r.alive && (r.alive.T?.length || r.alive.CT?.length)) {
    for (const s of ['T', 'CT']) for (const p of r.alive[s] || []) side.set(p, s);
  } else {
    for (let p = 0; p < demo.P; p++) {
      demo.state(p, r.freezeEnd, scratch);
      if (scratch.present && scratch.alive) side.set(p, scratch.side);
    }
  }
  let plant = null, defuse = null, explode = null;
  for (const b of demo.bomb || []) {
    if (b.tick < r.start || b.tick > (r.next ?? r.end)) continue;
    if (b.type === 'plant' && plant === null) plant = b;
    if (b.type === 'defuse' && defuse === null) defuse = b;
    if (b.type === 'explode' && explode === null) explode = b;
  }
  return { r, side, plant, defuse, explode };
}

function situation(demo, ri, info, alive, tick, st) {
  const s = { T: [], CT: [], planted: false, bombLeft: BOMB_SECONDS, timeLeft: 0 };
  const rate = demo.tickRate;
  for (const p of alive) {
    demo.state(p, tick, st);
    const hp = st.alive && st.hp > 0 ? st.hp : 60;
    const entry = { hp, gear: gearAt(demo, ri, p, tick, st), kit: st.defuser };
    (info.side.get(p) === 'CT' ? s.CT : s.T).push(entry);
  }
  const { plant, defuse } = info;
  if (plant && tick >= plant.tick && !(defuse && tick >= defuse.tick)) {
    s.planted = true;
    s.bombLeft = BOMB_SECONDS - (tick - plant.tick) / rate;
  }
  s.timeLeft = ROUND_SECONDS - (tick - info.r.freezeEnd) / rate;
  return s;
}

/** T's chance to win the round at ``tick`` (viewer: the bar under the score). */
export function winChanceAt(demo, tick) {
  const ri = demo.roundIndexAt(tick);
  const r = demo.rounds[ri];
  if (!r || tick < r.freezeEnd || tick > r.end) return null;
  const info = roundInfo(demo, ri);
  const st = demo._wpScratch || (demo._wpScratch = demo.state(0, tick));
  const alive = [];
  for (const p of info.side.keys()) {
    demo.state(p, tick, st);
    if (st.alive) alive.push(p);
  }
  if (info.defuse && tick >= info.defuse.tick) return 0;
  return winChanceT(situation(demo, ri, info, alive, tick, st));
}

// -- moves ----------------------------------------------------------------------------

const pct = (p) => `${Math.round(p * 100)}%`;

/** Russian plural: plural(3, 'раз', 'раза', 'раз') -> 'раза'. */
export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  return b >= 2 && b <= 4 ? few : many;
}
const names = (demo, list) => list.map((p) => demo.players[p]?.name || '?').join(', ');

/** Damage done by ``a`` to ``v`` with ticks in [t0, t1]. */
function damage(hurts, a, v, t0, t1) {
  let sum = 0;
  for (const h of hurts) {
    if (h[0] > t1) break;
    if (h[0] >= t0 && h[1] === a && h[2] === v) sum += h[3];
  }
  return sum;
}

function hurtsIn(demo, t0, t1) {
  const h = demo._hurtsSorted || (demo._hurtsSorted = [...demo.hurts].sort((x, y) => x[0] - y[0]));
  let lo = 0, hi = h.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (h[mid][0] < t0) lo = mid + 1; else hi = mid; }
  const out = [];
  for (let i = lo; i < h.length && h[i][0] <= t1; i++) out.push(h[i]);
  return out;
}

function classifyGain(gain, before, after) {
  if (before <= 0.3 && after >= 0.55) return 'brilliant';
  if (gain >= 0.18) return 'great';
  if (gain >= 0.09) return 'best';
  return 'good';
}

function classifyLoss(loss, threw) {
  if (loss >= 0.2 || threw) return 'blunder';
  if (loss >= 0.1) return 'mistake';
  if (loss >= 0.05) return 'inaccuracy';
  return 'neutral';
}

/** lichess' move accuracy from the mover's win % before and after (0..100). */
export function moveAccuracy(before, after) {
  const loss = Math.max(0, (before - after) * 100);
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

function reviewRound(demo, ri, ray, out) {
  const info = roundInfo(demo, ri);
  const { r, side } = info;
  const rate = demo.tickRate;
  const st = demo.state(0, r.freezeEnd), st2 = demo.state(0, r.freezeEnd);
  const alive = new Set(side.keys());
  const roundNum = r.num;
  const kills = demo.kills.filter((k) => k.round === ri && k.tick >= r.start && k.tick <= (r.next ?? r.end));
  const events = kills.map((k) => ({ tick: k.tick, kill: k }));
  if (info.plant) events.push({ tick: info.plant.tick, plant: info.plant });
  if (info.defuse) events.push({ tick: info.defuse.tick, defuse: info.defuse });
  events.sort((a, b) => a.tick - b.tick || (a.kill ? 0 : 1) - (b.kill ? 0 : 1));
  const chanceT = (tick, set = alive) => winChanceT(situation(demo, ri, info, set, tick, st));
  const forSide = (s, pT) => (s === 'T' ? pT : 1 - pT);
  const count = (s) => [...alive].filter((p) => side.get(p) === s).length;
  const curve = [[r.freezeEnd, chanceT(r.freezeEnd)]];
  const moves = [];
  const deaths = [];
  const clutch = new Map(); // side -> {player, before, enemies}
  let first = true;
  const roundEnd = r.end;
  const nm = (p) => demo.players[p]?.name || '?';
  for (const e of events) {
    const tick = e.tick;
    if (tick > roundEnd + 1 && !e.kill) continue;
    const before = chanceT(tick - 2);
    const countsBefore = { T: count('T'), CT: count('CT') };
    if (e.kill) {
      const k = e.kill;
      const vSide = side.get(k.victim) || k.victimSide;
      const aSide = k.attacker >= 0 ? side.get(k.attacker) || k.attackerSide : null;
      const lateDeath = tick > roundEnd; // after the round was decided (the bomb, a save hunted down)
      alive.delete(k.victim);
      const after = chanceT(tick);
      const countsAfter = { T: count('T'), CT: count('CT') };
      curve.push([tick, after]);
      const situ = (c) => (vSide === 'T' ? `${c.T}v${c.CT}` : `${c.CT}v${c.T}`);
      const tags = [];
      if (k.headshot) tags.push('в голову');
      if (k.penetrated) tags.push('прострел');
      if (k.smoke) tags.push('через дым');
      if (k.noscope) tags.push('ноускоп');
      if (k.blind) tags.push('вслепую');
      if (k.air) tags.push('в прыжке');
      const weapon = weaponName(k.weapon);
      // The killer's move.
      if (k.attacker >= 0 && k.attacker !== k.victim && !lateDeath) {
        if (k.teamkill || aSide === vSide) {
          moves.push({
            kind: 'teamkill', tick, round: ri, roundNum, player: k.attacker, side: aSide, cls: 'blunder',
            before: forSide(aSide, before), after: forSide(aSide, after), delta: -Math.abs(after - before) - 0.1,
            title: `Убил своего: ${nm(k.victim)}`, text: `Тимкилл (${weapon}) — команда осталась в меньшинстве.`, tags: [],
          });
        } else {
          const gain = forSide(aSide, after) - forSide(aSide, before);
          // Credit by the share of the damage: finishing someone else's work counts less.
          const hs = hurtsIn(demo, tick - 8 * rate, tick);
          const total = hs.filter((h) => h[2] === k.victim).reduce((a, h) => a + h[3], 0);
          const mine = damage(hs, k.attacker, k.victim, tick - 8 * rate, tick);
          const share = total > 0 ? Math.max(0.3, Math.min(1, mine / total)) : 1;
          const mtags = [...tags];
          if (first) mtags.unshift('открывающий');
          if (k.flashAssist) mtags.push('с флешки');
          const cAfter = aSide === 'T' ? `${countsAfter.T}v${countsAfter.CT}` : `${countsAfter.CT}v${countsAfter.T}`;
          moves.push({
            kind: 'kill', tick, round: ri, roundNum, player: k.attacker, side: aSide, victim: k.victim, kill: k,
            before: forSide(aSide, before), after: forSide(aSide, after), delta: gain * share, share, tags: mtags,
            title: `${first ? 'Открывающий килл' : 'Килл'}: ${nm(k.victim)}`,
            text: `${weapon}${mtags.length ? ` (${mtags.join(', ')})` : ''}. Теперь ${cAfter}, шансы ${pct(forSide(aSide, before))} → ${pct(forSide(aSide, after))}${share < 0.95 ? `; твоя доля урона — ${Math.round(share * 100)}%` : ''}.`,
          });
        }
      }
      if (k.assister >= 0 && k.flashAssist && side.get(k.assister) === aSide && !lateDeath) {
        moves.push({
          kind: 'assist', tick, round: ri, roundNum, player: k.assister, side: aSide, cls: 'good',
          before: forSide(aSide, before), after: forSide(aSide, after), delta: 0.3 * (forSide(aSide, after) - forSide(aSide, before)),
          title: `Флешка под килл: ${nm(k.victim)}`, text: `Ослеплённого ${nm(k.victim)} убил ${nm(k.attacker)}.`, tags: ['с флешки'],
        });
      }
      // The victim's move (judged once trades are known).
      demo.state(k.victim, tick - 2, st2);
      const mates = [...alive].filter((p) => side.get(p) === vSide);
      const nearMates = mates.filter((p) => {
        demo.state(p, tick, st);
        return st.alive && Math.hypot(st.x - k.pos[0], st.y - k.pos[1]) < TRADE_RANGE;
      });
      deaths.push({
        k, tick, vSide, aSide, before: forSide(vSide, before), after: forSide(vSide, after), first, lateDeath, aliveAfter: new Set(alive),
        countsBefore, situBefore: situ(countsBefore), situAfter: situ(countsAfter), nearMates, mates,
        bombCarrier: !info.plant || tick < info.plant.tick ? demo.bombAt(tick - 2)?.state === 'carried' && demo.bombAt(tick - 2)?.player === k.victim : false,
        gear: gearAt(demo, ri, k.victim, tick - 2, st2), weaponHeld: bestWeapon(demo, ri, k.victim, tick - 2),
        killerGear: k.attacker >= 0 ? gearAt(demo, ri, k.attacker, tick, demo.state(k.attacker, tick, st)) : 0,
        weapon, tags,
      });
      first = false;
      // A clutch starts when a side is down to one player against two or more.
      for (const s of ['T', 'CT']) {
        const mine = [...alive].filter((p) => side.get(p) === s);
        const enemies = [...alive].filter((p) => side.get(p) !== s).length;
        if (mine.length === 1 && enemies >= 1 && !clutch.has(s)) {
          clutch.set(s, { player: mine[0], before: forSide(s, after), enemies, tick });
        }
      }
    } else if (e.plant) {
      const after = chanceT(tick);
      curve.push([tick, after]);
      const p = e.plant.player;
      if (p >= 0 && side.get(p) === 'T') {
        const gain = after - before;
        const cls = before <= 0.3 ? 'great' : gain >= 0.09 ? 'best' : 'good';
        moves.push({
          kind: 'plant', tick, round: ri, roundNum, player: p, side: 'T', cls, before, after, delta: gain, tags: [],
          title: `Бомба установлена${e.plant.place ? ` (${e.plant.place})` : ''}`,
          text: `${countsBefore.T}v${countsBefore.CT} после установки: шансы T ${pct(before)} → ${pct(after)}.`,
        });
      }
    } else if (e.defuse) {
      curve.push([tick, 0]);
      const p = e.defuse.player;
      if (p >= 0 && side.get(p) === 'CT') {
        const beforeCT = 1 - before;
        const enemies = count('T');
        const left = info.plant ? BOMB_SECONDS - (tick - info.plant.tick) / rate : 0;
        const cls = beforeCT <= 0.35 && enemies > 0 ? 'brilliant' : 1 - beforeCT >= 0.18 ? 'great' : 'good';
        moves.push({
          kind: 'defuse', tick, round: ri, roundNum, player: p, side: 'CT', cls, before: beforeCT, after: 1, delta: 1 - beforeCT,
          tags: enemies ? ['при живых T'] : [],
          title: 'Бомба разминирована',
          text: `За ${Math.max(0, left).toFixed(1)} с до взрыва${enemies ? `, ${enemies} T ещё живы` : ''}. Шансы CT были ${pct(beforeCT)}.`,
        });
      }
    }
  }
  curve.push([roundEnd, r.winner === 'T' ? 1 : r.winner === 'CT' ? 0 : curve[curve.length - 1][1]]);

  // Deaths: traded? avoidable?
  for (const d of deaths) {
    const { k, tick, vSide } = d;
    if (k.weapon === 'planted_c4' || k.weapon === 'c4') {
      if (d.gear >= 1700) {
        moves.push({
          kind: 'death', tick, round: ri, roundNum, player: k.victim, side: vSide, cls: 'mistake', before: d.before, after: d.after,
          delta: -0.06, tags: ['взрыв'], title: 'Не ушёл от взрыва', text: `Погиб от C4 и потерял ${d.weaponHeld || 'оружие'} — в следующем раунде придётся докупаться.`,
        });
      }
      continue;
    }
    if (d.lateDeath) {
      if (d.gear >= 1700 && vSide !== r.winner) {
        moves.push({
          kind: 'death', tick, round: ri, roundNum, player: k.victim, side: vSide, cls: 'inaccuracy', before: d.before, after: d.after,
          delta: -0.05, tags: ['после раунда'], title: 'Убит после конца раунда',
          text: `Раунд уже проигран, а ${d.weaponHeld || 'оружие'} потеряно: прячься до конца, чтобы сохранить его.`,
        });
      }
      continue;
    }
    const trade = kills.find((t) => t.victim === k.attacker && t.tick > tick && t.tick <= tick + TRADE_SECONDS * rate
      && t.attacker >= 0 && (side.get(t.attacker) || t.attackerSide) === vSide);
    const raw = d.after - d.before; // <= 0
    const reasons = [];
    let f = 0.35;
    const killerAlive = k.attacker >= 0;
    if (trade) {
      f -= 0.15;
      reasons.push(`разменян через ${((trade.tick - tick) / rate).toFixed(1)} с (${nm(trade.attacker)})`);
      const tm = moves.find((m) => m.kill === trade);
      if (tm) { tm.tags.push('размен'); tm.text += ` Размен за ${nm(k.victim)}.`; }
    } else if (d.nearMates.length && killerAlive) {
      f += 0.35;
      reasons.push('тебя никто не разменял, хотя тиммейты были рядом');
    }
    const mine = d.countsBefore[vSide], theirs = d.countsBefore[vSide === 'T' ? 'CT' : 'T'];
    if (mine > theirs) { f += 0.25; reasons.push(`команда была в большинстве (${d.situBefore})`); }
    const dealt = killerAlive ? damage(hurtsIn(demo, tick - 6 * rate, tick), k.victim, k.attacker, tick - 6 * rate, tick) : 0;
    if (killerAlive && dealt === 0) { f += 0.2; reasons.push('убийце не нанесено урона'); }
    else if (dealt >= 60) { f -= 0.15; reasons.push(`по убийце ${dealt} урона — дуэль была почти выиграна`); }
    if (killerAlive && d.gear - d.killerGear >= 1500) { f += 0.25; reasons.push(`экипировка дороже, чем у убийцы ($${d.gear} против $${d.killerGear})`); }
    if (d.bombCarrier && vSide === 'T') { f += 0.2; reasons.push('умер с бомбой'); }
    if (!killerAlive || k.attacker === k.victim) { f += 0.3; reasons.push('смерть без противника (падение, свой урон)'); }
    // A death that was traded at once cost little, whatever else: the numbers are even again.
    f = Math.max(0.15, Math.min(trade ? 0.3 : 1.2, f));
    const loss = Math.min(-raw, 0.3) * f;
    const threw = !trade && d.before >= 0.75 && d.after < 0.5 && f >= 0.6;
    const cls = classifyLoss(loss, threw);
    const killer = killerAlive ? nm(k.attacker) : 'мир';
    // The advice for the most telling reason first.
    const tips = [];
    if (d.bombCarrier && vSide === 'T') tips.push('с бомбой не иди первым — отдай её тому, кто сзади');
    if (mine > theirs) tips.push('в большинстве не ищи дуэли — держи позицию, пусть соперник идёт на тебя');
    if (killerAlive && d.gear - d.killerGear >= 1500) tips.push('против эко держи дистанцию: у них пистолеты, у тебя винтовка');
    if (reasons.some((x) => x.startsWith('тебя никто'))) tips.push('выходи на пик, когда тиммейт может сразу разменять, или с флешкой');
    if (dealt === 0 && killerAlive && d.first) tips.push('не выходи первым без поддержки и информации');
    moves.push({
      kind: 'death', tick, round: ri, roundNum, player: k.victim, side: vSide, cls, before: d.before, after: d.before - loss,
      rawAfter: d.after, delta: -loss, tags: [...(d.first ? ['первая смерть'] : []), ...(trade ? ['разменян'] : [])],
      title: `${d.first ? 'Первая смерть' : 'Смерть'}: от ${killer} (${d.weapon})`,
      text: `${d.situBefore} → ${d.situAfter}, шансы ${pct(d.before)} → ${pct(d.after)}${reasons.length ? `; ${reasons.join('; ')}` : ''}.${tips.length ? ` Совет: ${tips[0]}.` : ''}`,
      reasons,
    });
  }

  // Missed trades: a teammate dies close by, the killer in plain sight, and
  // nobody answers within the trade window.
  for (const d of deaths) {
    const { k, tick, vSide } = d;
    if (d.lateDeath || k.attacker < 0 || k.attacker === k.victim || k.teamkill) continue;
    const answered = kills.some((t) => t.victim === k.attacker && t.tick > tick && t.tick <= tick + TRADE_SECONDS * rate);
    if (answered) continue;
    demo.state(k.attacker, tick, st2);
    if (!st2.alive) continue;
    const kx = st2.x, ky = st2.y, kz = st2.z;
    let best = null;
    for (const m of d.mates) {
      demo.state(m, tick + 0.3 * rate, st);
      if (!st.alive) continue;
      const dist = Math.hypot(st.x - kx, st.y - ky, st.z - kz);
      if (dist > (ray ? 1500 : 700)) continue;
      const diedSoon = kills.some((t) => t.victim === m && t.tick > tick && t.tick <= tick + 2 * rate);
      if (diedSoon) continue;
      const tried = damage(hurtsIn(demo, tick, tick + TRADE_SECONDS * rate), m, k.attacker, tick, tick + TRADE_SECONDS * rate) > 0;
      if (tried) continue;
      const visible = ray
        ? !ray.blocked(st.x, st.z + 64 - 18 * st.duck, -st.y, kx, kz + 60, -ky)
        : st.place && st.place === st2.place;
      if (!visible) continue;
      if (!best || dist < best.dist) best = { m, dist };
    }
    if (!best) continue;
    // What the trade would have been worth.
    const now = forSide(vSide, chanceT(tick, d.aliveAfter));
    const without = new Set(d.aliveAfter);
    without.delete(k.attacker);
    const traded = forSide(vSide, chanceT(tick, without));
    const loss = Math.max(0, traded - now) * 0.5;
    if (loss < 0.03) continue;
    moves.push({
      kind: 'miss', tick, round: ri, roundNum, player: best.m, side: vSide, cls: 'miss', before: now + loss, after: now, delta: -loss,
      tags: ['размен'], title: `Упущен размен за ${nm(k.victim)}`,
      text: `${nm(k.attacker)} убил ${nm(k.victim)} в ${Math.round(best.dist)} юнитах от тебя и был на виду, но за ${TRADE_SECONDS} с ответа не было. Размен поднял бы шансы до ${pct(traded)}. Совет: держи прицел туда, откуда стреляют по тиммейту.`,
    });
  }

  // Clutches and multi-kill swings.
  for (const [s, c] of clutch) {
    if (r.winner !== s || c.before > 0.3) continue;
    const mine = moves.filter((m) => m.player === c.player && m.tick >= c.tick && (m.kind === 'kill' || m.kind === 'defuse'));
    const last = mine[mine.length - 1];
    const label = `Клатч 1v${c.enemies}`;
    if (last) {
      last.cls = c.before <= 0.2 ? 'brilliant' : 'great';
      last.tags.push(label.toLowerCase());
      last.text += ` ${label} выигран при шансах ${pct(c.before)}.`;
    } else if (c.before <= 0.2) {
      moves.push({
        kind: 'clutch', tick: roundEnd, round: ri, roundNum, player: c.player, side: s, cls: 'brilliant', before: c.before, after: 1,
        delta: 1 - c.before, tags: [label.toLowerCase()], title: `${label} выигран`,
        text: `Остался один против ${c.enemies} (шансы ${pct(c.before)}) и довёл раунд до победы.`,
      });
    }
  }
  const byPlayer = new Map();
  for (const m of moves) if (m.kind === 'kill') (byPlayer.get(m.player) || byPlayer.set(m.player, []).get(m.player)).push(m);
  for (const list of byPlayer.values()) {
    for (let i = 0; i < list.length; i++) {
      let j = i, gain = 0;
      while (j < list.length && list[j].tick - list[i].tick <= 6 * rate) { gain += list[j].after - list[j].before; j++; }
      if (j - i >= 2 && gain >= 0.35 && list[i].before <= 0.45) {
        const last = list[j - 1];
        last.cls = 'brilliant';
        last.tags.push(`серия ${j - i}`);
        last.text += ` Серия из ${j - i} киллов за ${((last.tick - list[i].tick) / rate).toFixed(1)} с перевернула раунд: ${pct(list[i].before)} → ${pct(last.after)}.`;
      }
    }
  }

  // Saves: the round is lost, and a rifle walks into the next one.
  const lastEventP = curve.length > 1 ? curve[curve.length - 2][1] : curve[0][1];
  for (const [p, s] of side) {
    if (!alive.has(p) || !r.winner || r.winner === s) continue;
    if (kills.some((k) => k.victim === p)) continue;
    const chance = forSide(s, lastEventP);
    const w = bestWeapon(demo, ri, p, roundEnd);
    if (chance > 0.2 || weaponPrice(w) < 1700) continue;
    moves.push({
      kind: 'save', tick: roundEnd, round: ri, roundNum, player: p, side: s, cls: 'good', before: chance, after: chance, delta: 0,
      tags: ['сейв'], title: `Сейв: ${w}`, text: `Раунд было не спасти (шансы ${pct(chance)}) — ${w} сохранён на следующий.`,
    });
  }

  utilityMoves(demo, ri, info, moves);
  for (const m of moves) {
    if (!m.cls) m.cls = m.delta >= 0 ? classifyGain(m.delta, m.before, m.after) : classifyLoss(-m.delta, false);
    m.accuracy = m.delta >= 0 ? 100 : moveAccuracy(m.before, m.before + m.delta);
  }
  out.moves.push(...moves);
  out.rounds.push({ round: ri, num: roundNum, winner: r.winner, curve, plant: info.plant?.tick ?? null });
}

/** Flashes on teammates, flashes on enemies, HE and fire damage. */
function utilityMoves(demo, ri, info, moves) {
  const { r, side } = info;
  const rate = demo.tickRate;
  const nm = (p) => demo.players[p]?.name || '?';
  const groups = new Map(); // attacker:tick bucket -> blinds
  for (const b of demo.blinds || []) {
    const [tick, v, a, dur] = b;
    if (tick < r.freezeEnd || tick > r.end || a < 0 || !side.has(a)) continue;
    const key = `${a}:${Math.round(tick / 8)}`;
    if (!groups.has(key)) groups.set(key, { a, tick, list: [] });
    groups.get(key).list.push([v, dur]);
  }
  for (const g of groups.values()) {
    const s = side.get(g.a);
    const mates = g.list.filter(([v, dur]) => v !== g.a && side.get(v) === s && dur >= 0.7);
    const foes = g.list.filter(([v, dur]) => side.get(v) && side.get(v) !== s && dur >= 0.7);
    const mateSec = mates.reduce((a, [, d]) => a + d, 0), foeSec = foes.reduce((a, [, d]) => a + d, 0);
    if (mateSec >= 1.5 && mateSec > foeSec) {
      const died = mates.some(([v, dur]) => demo.kills.some((k) => k.victim === v && k.tick >= g.tick && k.tick <= g.tick + Math.min(dur, 3) * rate));
      moves.push({
        kind: 'teamflash', tick: g.tick, round: ri, roundNum: r.num, player: g.a, side: s, cls: died ? 'mistake' : 'inaccuracy',
        before: 0.5, after: 0.5 - (died ? 0.1 : 0.05), delta: died ? -0.1 : -0.05, tags: ['флешка'],
        title: `Ослепил своих: ${names(demo, mates.map(([v]) => v))}`,
        text: `На ${mateSec.toFixed(1)} с${died ? ', и ослеплённый тиммейт погиб' : ''}. Совет: предупреждай о флешке и кидай её из-за угла с отскоком.`,
      });
    } else if (foeSec >= 3) {
      moves.push({
        kind: 'flash', tick: g.tick, round: ri, roundNum: r.num, player: g.a, side: s, cls: 'good', before: 0.5, after: 0.5, delta: 0,
        tags: ['флешка'], title: `Флешка: ${foes.length} ${foes.length === 1 ? 'противник' : 'противника'}`,
        text: `Ослепил ${names(demo, foes.map(([v]) => v))} на ${foeSec.toFixed(1)} с.`,
      });
    }
  }
  const nade = new Map();
  for (const h of demo.hurts) {
    const [tick, a, v, dmg, , , w] = h;
    if (tick < r.freezeEnd || tick > r.end || a < 0 || a === v || !side.has(a)) continue;
    if (w !== 'hegrenade' && w !== 'inferno' && w !== 'molotov' && w !== 'incgrenade') continue;
    const kind = w === 'hegrenade' ? 'he' : 'fire';
    const key = `${kind}:${a}:${kind === 'he' ? Math.round(tick / 16) : 0}`;
    if (!nade.has(key)) nade.set(key, { kind, a, tick, foe: 0, mate: 0, hit: new Set() });
    const n = nade.get(key);
    if (side.get(v) === side.get(a)) n.mate += dmg;
    else { n.foe += dmg; n.hit.add(v); }
  }
  for (const n of nade.values()) {
    const label = n.kind === 'he' ? 'HE' : 'Молотов';
    if (n.mate >= 30 && n.mate > n.foe) {
      moves.push({
        kind: 'utility', tick: n.tick, round: ri, roundNum: r.num, player: n.a, side: side.get(n.a), cls: 'inaccuracy',
        before: 0.5, after: 0.45, delta: -0.05, tags: [label], title: `${label} по своим: ${n.mate} урона`,
        text: `Свои получили ${n.mate} урона${n.foe ? `, противники — ${n.foe}` : ''}.`,
      });
    } else if (n.foe >= (n.kind === 'he' ? 50 : 60)) {
      moves.push({
        kind: 'utility', tick: n.tick, round: ri, roundNum: r.num, player: n.a, side: side.get(n.a), cls: 'good', before: 0.5, after: 0.5,
        delta: 0, tags: [label], title: `${label}: ${n.foe} урона`, text: `По ${names(demo, [...n.hit])}.`,
      });
    }
  }
}

/**
 * The review of a whole match: {moves (by tick), rounds: [{round, num,
 * winner, curve: [[tick, T's chance]]}], players: [report]}. ``ray`` (the
 * map's ray caster) lets "missed trade" check line of sight. Cached.
 */
export function reviewMatch(demo, { ray = null } = {}) {
  const key = ray ? 'ray' : 'plain';
  if (demo._review?.key === key) return demo._review;
  const out = { key, moves: [], rounds: [] };
  demo.rounds.forEach((r, ri) => {
    if (r.knife || !(r.end > r.freezeEnd)) return;
    reviewRound(demo, ri, ray, out);
  });
  out.moves.sort((a, b) => a.tick - b.tick);
  out.players = demo.players.map((_, p) => playerReport(demo, out, p));
  demo._review = out;
  return out;
}

// -- the coach -----------------------------------------------------------------------

function playerReport(demo, review, p) {
  const moves = review.moves.filter((m) => m.player === p);
  const counts = Object.fromEntries(COUNTED.map((c) => [c, 0]));
  for (const m of moves) if (counts[m.cls] !== undefined) counts[m.cls]++;
  const judged = moves.filter((m) => m.kind !== 'flash' && m.kind !== 'utility' || m.delta < 0);
  const accuracy = judged.length ? judged.reduce((a, m) => a + m.accuracy, 0) / judged.length : null;
  const impact = moves.reduce((a, m) => a + m.delta, 0);
  const openK = moves.filter((m) => m.kind === 'kill' && m.tags.includes('открывающий')).length;
  const openD = moves.filter((m) => m.kind === 'death' && m.tags.includes('первая смерть')).length;
  const untraded = moves.filter((m) => m.kind === 'death' && m.reasons?.some((x) => x.startsWith('тебя никто'))).length;
  const upAMan = moves.filter((m) => m.kind === 'death' && m.reasons?.some((x) => x.startsWith('команда была в большинстве'))).length;
  const misses = counts.miss;
  const trades = moves.filter((m) => m.kind === 'kill' && m.tags.includes('размен')).length;
  const clutches = moves.filter((m) => m.tags.some((t) => t.startsWith('клатч'))).map((m) => `${m.tags.find((t) => t.startsWith('клатч')).replace('клатч ', '')} в ${m.roundNum}-м`);
  const teamFlash = moves.filter((m) => m.kind === 'teamflash').length;
  const util = moves.filter((m) => m.kind === 'utility' && m.delta >= 0).length + moves.filter((m) => m.kind === 'flash').length;
  const bomb = moves.filter((m) => m.reasons?.includes('умер с бомбой')).length;
  const saves = moves.filter((m) => m.kind === 'save').length;
  const deaths = moves.filter((m) => m.kind === 'death').length;
  const times = (n) => `${n} ${plural(n, 'раз', 'раза', 'раз')}`;
  const strengths = [], weaknesses = [];
  if (openK >= 3 && openK > openD) strengths.push([openK - openD, `Открывающие дуэли: ${openK} выиграно, ${openD} проиграно — хорошо начинаешь раунды.`]);
  if (trades >= 2) strengths.push([trades, `Разменивал тиммейтов ${times(trades)} — играешь от команды.`]);
  if (clutches.length) strengths.push([5 * clutches.length, `${plural(clutches.length, 'Клатч', 'Клатчи', 'Клатчи')}: ${clutches.join(', ')}.`]);
  if (counts.brilliant) strengths.push([4 * counts.brilliant, `${counts.brilliant} ${plural(counts.brilliant, 'бриллиантовый ход', 'бриллиантовых хода', 'бриллиантовых ходов')} — моменты, которые переворачивали раунды.`]);
  if (util >= 3) strengths.push([util, `Полезные гранаты: ${times(util)} (урон, ослепление противников).`]);
  if (saves >= 2) strengths.push([saves, `Сохранял оружие в безнадёжных раундах (${times(saves)}) — экономия команды.`]);
  if (openD >= 3 && openD > openK) weaknesses.push([openD - openK + 1, `Первая смерть в раунде ${times(openD)} (открывающих киллов: ${openK}). Совет: не выходи первым без флешки и без тиммейта, готового к размену.`]);
  if (untraded >= Math.max(3, 0.3 * deaths)) weaknesses.push([untraded, `${untraded} ${plural(untraded, 'смерть', 'смерти', 'смертей')} без размена, хотя тиммейты были рядом. Совет: играй в паре — пикай, когда тебя могут разменять.`]);
  if (misses >= 2) weaknesses.push([misses + 0.5, `${misses} ${plural(misses, 'упущенный размен', 'упущенных размена', 'упущенных разменов')}. Совет: когда тиммейт вступает в дуэль рядом, держи прицел на том же углу.`]);
  if (upAMan >= Math.max(3, 0.3 * deaths)) weaknesses.push([upAMan, `Умирал в большинстве ${times(upAMan)}. Совет: при преимуществе играй от позиции и времени, не ищи дуэли.`]);
  if (teamFlash >= 2) weaknesses.push([teamFlash, `Слепил своих ${times(teamFlash)}. Совет: предупреждай о флешках и кидай их с отскоком.`]);
  if (bomb >= 3) weaknesses.push([bomb, `Умирал с бомбой ${times(bomb)}. Совет: с бомбой не иди первым.`]);
  if (counts.blunder >= 2) weaknesses.push([counts.blunder, `${counts.blunder} ${plural(counts.blunder, 'зевок', 'зевка', 'зевков')} — смерти, которые больше всего стоили раунда. Пересмотри их по кнопке ▶.`]);
  strengths.sort((a, b) => b[0] - a[0]);
  weaknesses.sort((a, b) => b[0] - a[0]);
  return {
    player: p, counts, accuracy, impact, moves: moves.length,
    strengths: strengths.slice(0, 3).map((x) => x[1]), weaknesses: weaknesses.slice(0, 3).map((x) => x[1]),
  };
}

/** The move of ``player`` to show around ``tick`` (from 0.3 s before to 4 s after it), or null. */
export function moveAt(moves, player, tick, rate) {
  let found = null;
  for (const m of moves) {
    if (m.tick - 0.3 * rate > tick) break;
    if (m.player === player && tick <= m.tick + 4 * rate) found = m;
  }
  return found;
}
