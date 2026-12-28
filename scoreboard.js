/* Buzzerline web scoreboard: pure game state. Times are milliseconds; every call that depends on time takes `now`
   (wall-clock ms) so a running clock survives a reload and tests drive time directly. */
(function (root) {
  'use strict';
  // A countdown that can be started, stopped and set. Remaining time is computed from when it started.
  function Timer(ms) { this.left = ms; this.startedAt = null; }
  Timer.prototype.running = function () { return this.startedAt != null; };
  Timer.prototype.remaining = function (now) {
    return this.startedAt == null ? this.left : Math.max(0, this.left - (now - this.startedAt));
  };
  Timer.prototype.start = function (now) { if (this.startedAt == null && this.left > 0) this.startedAt = now; };
  Timer.prototype.stop = function (now) { if (this.startedAt != null) { this.left = this.remaining(now); this.startedAt = null; } };
  Timer.prototype.set = function (ms, now) { var r = this.running(); this.left = Math.max(0, ms); this.startedAt = r ? now : null; };
  Timer.from = function (o) { var t = new Timer(o.left); t.startedAt = o.startedAt; return t; };

  // Translated pages: labels keyed by the English text, looked up by <html lang>; English is the fallback.
  var LANG = (typeof document !== 'undefined' && document.documentElement.lang) || 'en';
  /*L10N*/var STR = {
    de: { Home: 'Heim', Away: 'Gast', OT: 'Verl.', 'OT{n}': 'Verl. {n}', 'H{n}': '{n}. Halbzeit', 'Q{n}': '{n}. Viertel' },
    es: { Home: 'Local', Away: 'Visitante', OT: 'Prórroga', 'OT{n}': 'Prórroga {n}', 'H{n}': '{n}.ª parte', 'Q{n}': '{n}.º cuarto' },
    fr: { Home: 'Domicile', Away: 'Extérieur', OT: 'Prol.', 'OT{n}': 'Prol. {n}', 'H{n}': 'MT{n}', 'Q{n}': 'QT{n}' },
    ja: { Home: 'ホーム', Away: 'アウェイ', OT: '延長', 'OT{n}': '延長{n}', 'H{n}': '第{n}ハーフ', 'Q{n}': '第{n}Q' },
    ko: { Home: '홈', Away: '원정', OT: '연장', 'OT{n}': '연장 {n}', 'H{n}': '{n}하프', 'Q{n}': '{n}쿼터' },
    'zh-Hans': { Home: '主队', Away: '客队', OT: '加时', 'OT{n}': '加时{n}', 'H{n}': '第{n}半场', 'Q{n}': '第{n}节' },
    'zh-Hant': { Home: '主隊', Away: '客隊', OT: '延長賽', 'OT{n}': '延長賽{n}', 'H{n}': '第{n}半場', 'Q{n}': '第{n}節' }
  };/*/L10N*/
  function tr(s, n) { var t = STR[LANG]; return ((t && t[s]) || s).replace('{n}', n); }
  var DEFAULTS = { periodMin: 10, periods: 4, otMin: 5, shotFull: 24, shotShort: 14, bonusAt: 5, shotOn: true };

  function Game(cfg) {
    this.cfg = {}; for (var k in DEFAULTS) this.cfg[k] = cfg && cfg[k] != null ? cfg[k] : DEFAULTS[k];
    this.names = [tr('Home'), tr('Away')];
    this.score = [0, 0]; this.fouls = [0, 0]; this.period = 1;
    this.clock = new Timer(this.periodMs(1));
    this.shot = new Timer(this.cfg.shotFull * 1000);
    this.history = [];     // undo stack of {t:'score'|'foul', team, n}
    this.ended = { game: false, shot: false };   // horn already sounded for this zero
  }
  Game.prototype.periodMs = function (p) { return (p > this.cfg.periods ? this.cfg.otMin : this.cfg.periodMin) * 60000; };
  Game.prototype.periodLabel = function (p) {
    p = p || this.period;
    if (p > this.cfg.periods) return p - this.cfg.periods === 1 ? tr('OT') : tr('OT{n}', p - this.cfg.periods);
    return tr(this.cfg.periods === 2 ? 'H{n}' : 'Q{n}', p);
  };
  Game.prototype.add = function (team, n) { this.score[team] += n; this.history.push({ t: 'score', team: team, n: n }); };
  Game.prototype.foul = function (team, n) {
    n = n == null ? 1 : n;
    if (this.fouls[team] + n < 0) return;
    this.fouls[team] += n; this.history.push({ t: 'foul', team: team, n: n });
  };
  Game.prototype.undo = function () {
    var h = this.history.pop(); if (!h) return null;
    if (h.t === 'score') this.score[h.team] -= h.n; else this.fouls[h.team] -= h.n;
    return h;
  };
  // A team is in the bonus once the OTHER team has `bonusAt` or more fouls this period.
  Game.prototype.inBonus = function (team) { return this.fouls[1 - team] >= this.cfg.bonusAt; };
  // The shot clock is off when the game clock has less time left than the shot clock (it can't expire first).
  Game.prototype.shotOff = function (now) { return !this.cfg.shotOn || this.clock.remaining(now) < this.shot.remaining(now); };
  Game.prototype.running = function () { return this.clock.running(); };
  Game.prototype.start = function (now) {
    if (this.clock.remaining(now) <= 0) return false;
    this.clock.start(now);
    if (this.cfg.shotOn && this.shot.remaining(now) > 0) this.shot.start(now);
    return true;
  };
  Game.prototype.stop = function (now) { this.clock.stop(now); this.shot.stop(now); };
  Game.prototype.toggle = function (now) { if (this.running()) { this.stop(now); return false; } return this.start(now); };
  Game.prototype.resetShot = function (full, now) {
    this.shot.set((full ? this.cfg.shotFull : this.cfg.shotShort) * 1000, now);
    if (this.running() && this.cfg.shotOn) this.shot.start(now);
    this.ended.shot = false;
  };
  // Called every frame. Returns 'game' when the game clock just hit zero, 'shot' on a shot clock violation.
  // Either one stops both clocks, as a horn stops play.
  Game.prototype.tick = function (now) {
    if (this.clock.running() && this.clock.remaining(now) <= 0) {
      this.stop(now); this.clock.left = 0;
      if (!this.ended.game) { this.ended.game = true; return 'game'; }
    }
    if (this.cfg.shotOn && this.shot.running() && this.shot.remaining(now) <= 0) {
      var off = this.clock.remaining(now) < 0.001;
      this.stop(now); this.shot.left = 0;
      if (!off && !this.ended.shot) { this.ended.shot = true; return 'shot'; }
    }
    return null;
  };
  // Next or previous period: fresh clock and shot clock, team fouls reset (they count per period).
  Game.prototype.setPeriod = function (p, now) {
    if (p < 1) return;
    this.stop(now); this.period = p; this.fouls = [0, 0];
    this.history = this.history.filter(function (h) { return h.t === 'score'; });
    this.clock = new Timer(this.periodMs(p)); this.shot = new Timer(this.cfg.shotFull * 1000);
    this.ended = { game: false, shot: false };
  };
  Game.prototype.toJSON = function () {
    return { cfg: this.cfg, names: this.names, score: this.score, fouls: this.fouls, period: this.period,
      clock: { left: this.clock.left, startedAt: this.clock.startedAt }, shot: { left: this.shot.left, startedAt: this.shot.startedAt },
      history: this.history, ended: this.ended };
  };
  Game.from = function (o) {
    var g = new Game(o.cfg);
    ['names', 'score', 'fouls', 'period', 'history', 'ended'].forEach(function (k) { if (o[k] != null) g[k] = o[k]; });
    g.clock = Timer.from(o.clock); g.shot = Timer.from(o.shot);
    return g;
  };

  // Game clock: m:ss, with tenths (s.t) in the last minute. Shot clock: whole seconds, tenths under 5.
  function fmtClock(ms) {
    if (ms < 60000) { var t = Math.floor(ms / 100); return Math.floor(t / 10) + '.' + (t % 10); }
    var s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + s % 60;
  }
  function fmtShot(ms) {
    if (ms < 5000 && ms > 0) { var t = Math.floor(ms / 100); return Math.floor(t / 10) + '.' + (t % 10); }
    return String(Math.ceil(ms / 1000));
  }

  var M = { Timer: Timer, Game: Game, DEFAULTS: DEFAULTS, fmtClock: fmtClock, fmtShot: fmtShot };
  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.Scoreboard = M;
})(typeof window !== 'undefined' ? window : this);
