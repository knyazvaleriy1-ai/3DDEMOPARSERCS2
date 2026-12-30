// The "Разбор" tab: the match review of review.js, presented like a chess
// game review. Accuracy and move classes for every player, the coach's
// summary, and the moves round by round; ▶ plays a move in the player's eyes
// with the coach's comment on screen, "Разбор с тренером" steps through the
// key moves one after another.
import { CLASSES, COUNTED, KEY_CLASSES, plural, reviewMatch } from './review.js';
import { COLORS, esc, fmtTime } from './util.js';

const PRE = 3; // s of play before a move
const POST = 1.6; // ... and after it

const badge = (cls, big = false) => {
  const c = CLASSES[cls];
  return `<span class="mv-badge${big ? ' big' : ''}" style="background:${c.color}" title="${esc(c.label)}">${esc(c.icon)}</span>`;
};

/** A round's chances as a small SVG: the reviewed player's side, with their moves as dots. */
function sparkline(demo, round, side, moves) {
  const W = 220, H = 30;
  const r = demo.rounds[round.round];
  const t0 = r.freezeEnd, t1 = Math.max(r.end, t0 + 1);
  const X = (t) => (((t - t0) / (t1 - t0)) * W).toFixed(1);
  const Y = (pT) => ((1 - (side === 'T' ? pT : 1 - pT)) * H).toFixed(1);
  let d = '';
  round.curve.forEach(([t, p], i) => {
    d += i ? `H${X(t)}V${Y(p)}` : `M${X(t)},${Y(p)}`;
  });
  const dots = moves.map((m) => {
    const p = side === m.side ? m.after : 1 - m.after;
    return `<circle cx="${X(m.tick)}" cy="${((1 - p) * H).toFixed(1)}" r="3.2" fill="${CLASSES[m.cls].color}"/>`;
  }).join('');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="#3a414d" stroke-dasharray="3 3"/>
    <path d="${d}" fill="none" stroke="${COLORS[side]}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>${dots}</svg>`;
}

export class ReviewPanel {
  constructor(el, app) {
    this.el = el;
    this.app = app;
    this.data = null;
    this.player = -1;
    this.keyOnly = true;
    this.tour = null; // {list, i}: stepping through the key moves
    el.addEventListener('click', (e) => this._onClick(e));
    el.addEventListener('change', (e) => this._onChange(e));
  }

  get viewer() { return this.app.viewer; }
  get demo() { return this.app.demo; }

  reset() {
    this.data = null;
    this.tour = null;
    this.player = -1;
    this.viewer.review = null;
  }

  _data() {
    if (!this.demo) return null;
    if (!this.data) this.data = reviewMatch(this.demo, { ray: this.viewer.map?.raycaster() || null });
    return this.data;
  }

  /** Review ``p``: their moves drive the coach on screen and the timeline marks. */
  select(p) {
    this.player = p;
    const data = this._data();
    this.viewer.review = { player: p, moves: data.moves.filter((m) => m.player === p), coach: this.viewer.review?.coach ?? true };
    this.render();
  }

  render() {
    const data = this._data();
    if (!data) { this.el.innerHTML = ''; return; }
    const d = this.demo;
    if (this.player < 0) {
      const focus = this.viewer.focus;
      const best = data.players.reduce((a, r) => (r.impact > (a?.impact ?? -Infinity) ? r : a), null);
      this.select(focus >= 0 ? focus : best ? best.player : 0);
      return;
    }
    const rep = data.players[this.player];
    const v = this.viewer;
    // Side in the first round played (startSide can come from a knife round before the match).
    const first = d.rounds.find((r) => !r.knife && (r.alive?.T?.length || r.alive?.CT?.length));
    const side = (p) => (first ? (first.alive.CT || []).includes(p) ? 'CT' : 'T' : d.players[p]?.startSide || 'T');
    const rows = [...data.players].filter((r) => r.moves).sort((a, b) => (b.accuracy ?? 0) - (a.accuracy ?? 0));
    const fmtImpact = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`;
    this.el.innerHTML = `
      <div class="panel">
        <h3>Разбор матча</h3>
        <p class="muted small">Как анализ партии в шахматах. Модель считает шансы команды на раунд (живые
          и их здоровье, экипировка, бомба, время), и каждый килл, смерть, установка и разминирование
          получают оценку по тому, как изменили шансы: <b>!!</b> бриллиантовый, <b>!</b> отличный, <b>★</b> лучший,
          <b>✓</b> хороший, <b>?!</b> неточность, <b>?</b> ошибка, <b>??</b> зевок, <b>✕</b> упущение (не разменял тиммейта).
          Смерть оценивается по тому, можно ли было её избежать: разменяли ли, был ли перевес, нанесён ли урон.</p>
        <table class="rv-table">
          <thead><tr><th>Игрок</th><th title="Точность, как в шахматах">Точн.</th><th title="Вклад в раунды: сумма изменений шансов команды">Вклад</th>
            <th>${badge('brilliant')}</th><th>${badge('great')}</th><th>${badge('inaccuracy')}</th><th>${badge('mistake')}</th><th>${badge('blunder')}</th><th>${badge('miss')}</th></tr></thead>
          <tbody>${rows.map((r) => `
            <tr data-player="${r.player}" class="${r.player === this.player ? 'sel' : ''}">
              <td><span class="side-dot" style="background:${COLORS[side(r.player)]}"></span>${esc(d.players[r.player].name)}</td>
              <td class="num">${r.accuracy === null ? '—' : r.accuracy.toFixed(1)}</td>
              <td class="num ${r.impact >= 0 ? 'pos' : 'neg'}">${fmtImpact(r.impact)}</td>
              ${['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder', 'miss'].map((c) => `<td class="num">${r.counts[c] || ''}</td>`).join('')}
            </tr>`).join('')}</tbody>
        </table>
      </div>
      <div class="panel rv-player">
        <div class="rv-head">
          <div class="rv-acc"><b>${rep.accuracy === null ? '—' : rep.accuracy.toFixed(1)}</b><span>точность</span></div>
          <div><div class="rv-name">${esc(d.players[this.player].name)}</div>
            <div class="muted small">Вклад в раунды: <b class="${rep.impact >= 0 ? 'pos' : 'neg'}">${fmtImpact(rep.impact)}</b>
              (${Math.abs(rep.impact).toFixed(1)} ${plural(Math.round(Math.abs(rep.impact)), 'раунд', 'раунда', 'раундов')} ${rep.impact >= 0 ? 'добавил' : 'отнял'} у команды)</div></div>
        </div>
        <div class="rv-counts">${COUNTED.map((c) => `<div>${badge(c)}<span>${esc(CLASSES[c].label)}</span><b>${rep.counts[c]}</b></div>`).join('')}</div>
        <div class="rv-coach">
          <div class="rv-coach-title">🎓 Тренер</div>
          ${rep.strengths.length ? `<ul class="good">${rep.strengths.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          ${rep.weaknesses.length ? `<ul class="bad">${rep.weaknesses.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          ${!rep.strengths.length && !rep.weaknesses.length ? '<p class="muted small">Ровная игра: ни ярких сильных сторон, ни повторяющихся ошибок.</p>' : ''}
        </div>
        <div class="btn-row">
          <button class="btn primary" data-act="tour">${this.tour ? '■ Остановить разбор' : '▶ Разбор с тренером'}</button>
          <button class="btn small" data-act="prev" title="Предыдущий ключевой момент">◀</button>
          <button class="btn small" data-act="next" title="Следующий ключевой момент">▶</button>
        </div>
        <label class="check"><input type="checkbox" data-opt="keyOnly" ${this.keyOnly ? 'checked' : ''}> Только ключевые моменты</label>
        <label class="check"><input type="checkbox" data-opt="coach" ${v.review?.coach ? 'checked' : ''}> Подсказки тренера на экране</label>
        <label class="check"><input type="checkbox" data-opt="wp" ${v.settings.wpBar ? 'checked' : ''}> Шансы на раунд под табло</label>
        <p class="muted small">Оценки — эвристическая модель, а не нейросеть: она не видит прицел, звук и
          договорённости команды. Смотрите момент целиком (▶), прежде чем соглашаться с тренером.</p>
      </div>
      <div class="rv-list"></div>`;
    this.renderList();
  }

  _moves() {
    const list = this._data().moves.filter((m) => m.player === this.player);
    return this.keyOnly ? list.filter((m) => KEY_CLASSES.has(m.cls)) : list.filter((m) => m.cls !== 'neutral');
  }

  renderList() {
    const el = this.el.querySelector('.rv-list');
    if (!el) return;
    const d = this.demo, rate = d.tickRate;
    const moves = this._moves();
    const byRound = new Map();
    for (const m of moves) (byRound.get(m.round) || byRound.set(m.round, []).get(m.round)).push(m);
    const active = this.tour ? this.tour.list[this.tour.i] : this._active;
    el.innerHTML = moves.length ? [...byRound].map(([ri, list]) => {
      const round = this._data().rounds.find((x) => x.round === ri);
      const r = d.rounds[ri];
      const side = list[0].side;
      const won = r.winner === side;
      return `<div class="rv-round">
        <div class="rv-round-head"><b>Раунд ${r.num}</b> <span class="muted">· за ${side} · ${won ? 'победа' : 'поражение'}</span></div>
        ${round ? sparkline(d, round, side, list) : ''}
        ${list.map((m) => `
          <div class="rv-move${m === active ? ' active' : ''}" data-tick="${m.tick}" data-kind="${m.kind}">
            ${badge(m.cls, true)}
            <div><div class="title">${esc(m.title)} <span class="muted small">${fmtTime((m.tick - r.freezeEnd) / rate)}</span></div>
              <div class="text">${esc(m.text)}</div></div>
            <button class="btn small" data-act="watch" title="Смотреть момент">▶</button>
          </div>`).join('')}
      </div>`;
    }).join('') : `<p class="muted">${this.keyOnly ? 'Ключевых моментов нет — снимите «Только ключевые».' : 'Нет оценённых моментов.'}</p>`;
  }

  _find(el) {
    const tick = Number(el.dataset.tick), kind = el.dataset.kind;
    return this._moves().find((m) => m.tick === tick && m.kind === kind);
  }

  _onChange(e) {
    const t = e.target;
    if (!t.dataset.opt) return;
    const v = this.viewer;
    if (t.dataset.opt === 'keyOnly') { this.keyOnly = t.checked; this.renderList(); }
    if (t.dataset.opt === 'coach' && v.review) v.review.coach = t.checked;
    if (t.dataset.opt === 'wp') v.setWpBar(t.checked);
  }

  _onClick(e) {
    const row = e.target.closest('tr[data-player]');
    if (row) { this.tour = null; this.select(Number(row.dataset.player)); return; }
    const btn = e.target.closest('[data-act]');
    const card = e.target.closest('.rv-move');
    if (!btn && card) { this.watch(this._find(card)); return; }
    if (!btn) return;
    switch (btn.dataset.act) {
      case 'watch': this.tour = null; this.watch(this._find(card)); break;
      case 'tour':
        if (this.tour) { this.tour = null; this.viewer.pause(); this.render(); break; }
        this.tour = { list: this._moves().filter((m) => KEY_CLASSES.has(m.cls)), i: 0 };
        if (!this.tour.list.length) { this.tour = null; break; }
        this.render();
        this._play();
        break;
      case 'prev':
      case 'next': this._step(btn.dataset.act === 'next' ? 1 : -1); break;
      default:
    }
  }

  /** The key move before / after the current one (or the playhead). */
  _step(dir) {
    const list = this._moves().filter((m) => KEY_CLASSES.has(m.cls));
    if (!list.length) return;
    if (this.tour) {
      this.tour.i = Math.max(0, Math.min(list.length - 1, this.tour.i + dir));
      this.tour.list = list;
      this._play();
      return;
    }
    const t = this._active ? this._active.tick : this.viewer.tick;
    const m = dir > 0 ? list.find((x) => x.tick > t + 1) : [...list].reverse().find((x) => x.tick < t - 1);
    if (m) this.watch(m);
  }

  _play() {
    const t = this.tour;
    if (!t) return;
    const m = t.list[t.i];
    this.watch(m, () => {
      if (this.tour !== t) return;
      if (t.i + 1 >= t.list.length) { this.tour = null; this.render(); return; }
      t.i++;
      setTimeout(() => { if (this.tour === t) this._play(); }, 700);
    });
  }

  /** Play ``m`` in the player's eyes, with the coach's comment on screen. */
  watch(m, onEnd) {
    if (!m) return;
    const v = this.viewer, rate = this.demo.tickRate;
    this._active = m;
    if (!v.review || v.review.player !== m.player) this.select(m.player);
    const from = m.tick - (m.kind === 'save' || m.kind === 'clutch' ? 5 : PRE) * rate;
    v.setTick(from);
    v.setMode('pov', m.player);
    v.playRange(from, m.tick + POST * rate, () => onEnd?.());
    this.renderList();
    this.el.querySelector('.rv-move.active')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}
