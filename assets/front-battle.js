/* front-battle.js — build 2026-11-28i14
   2026-11-28i14: кнопка «Фронты» перенесена в боевую часть симулятора — командная панель раунда #round-controls (#battle-playback); стили static вместо fixed;
   2026-11-27i13: фикс самоурона фронта — урон победителя применялся самой победившей стороне (инверсия получателя);
   i12: ввод подкрепления СОЗДАЁТ новые корабли по образам классов (R34), а не оживляет мёртвых;
   R28: разблокировка по первым потерям, пауза 3 −1 за победу во фронте (ничья не двигает), счётчик в логе фронта и панели;
   R29: спрос ceil(потери с прошлого ввода × 0,5), потери копятся между вводами; R30/R31: квоты + water-filling;
   R33: ввод крейсеров/линкоров уменьшает фронт; диагностика точек отказа; старт боя до закрытия диалога состава.
   2026-11-27i7: фикс TypeError «Cannot assign to read only property 'attackMin'» — сдвиг нижних границ
   (бонус FB-2 и штраф за уничтоженные слоты) применяется и откатывается только на размороженных копиях;
   откат точный, по сохранённым оригиналам границ; объявлен ctx.injected (ввод резерва больше не падает).
   2026-11-27i6: бонусы Командира флота учитываются в бросках фронта и мощи слотов.
   2026-11-27i5: показатель мощи одного корабля в строках слотов панели.
   2026-11-27i4: правило 1 — уничтоженный слот не бросает (авто-поражение/авто-победа); правило 2 —
   живой штраф канвасу −1 за уничтоженный слот, стакается до −5, по НИЖНИМ границам атаки/защиты.
   2026-11-27i3: редизайн панели «БИТВА ФРОНТОВ» (статус в заголовке, счёт «Сторона 1 — Сторона 2», пять строк слотов на сторону);   2026-11-27i3: редизайн панели «БИТВА ФРОНТОВ» (статус в заголовке, счёт «Сторона 1 — Сторона 2», пять строк слотов на сторону);
   2026-11-27i2: FB-2 — временный бонус канвасу от перевеса побед последнего раунда фронта (нативно через opts.bonuses движка),
   минимальный урон 1 победившей пары (фикс «висячего» последнего корабля), строка бонусов/модов в журнале фронта;
   2026-11-27i: битва фронтов — пошаговая стадия: каждое нажатие «Проиграть следующий раунд» чередует раунд фронта и раунд канваса;
   полный лог атак по всем слотам обеих сторон (консоль + боевой лог); моды P-I3 применяются при финале фронта через размороженную копию;
   мутации reviveUnits/penalizeClass/finalizeState вынесены на копии состояния (исправление TypeError на замороженном состоянии).
   2026-11-27g: дизайн «Состав канваса» — ползунки между названием и полем ввода, связаны лимитом 3000; поле ввода уменьшено.
   2026-11-27f: диалог состава — нативный <dialog> (top-layer поверх окна симулятора);
   плавающая кнопка и панель отчёта перенесены внутрь #battle-dialog.
   Механика битвы фронтов (свод правил v9) + интеграция в тактический симулятор.
   Подключать ПОСЛЕ app.js: <script src="assets/front-battle.js"></script>
   Требует правки лимита в app.js: 1500 -> 6000 (R6/R38). */
'use strict';
(() => {
    if (!window.BattleEngine || !window.galaxyApp) {
        console.error('[front-battle] Не найден BattleEngine или galaxyApp — модуль подключён раньше app.js.');
        return;
    }
    const ENGINE = window.BattleEngine,
    app = window.galaxyApp,
    CANVAS_LIMIT = 3000, /* R6 */
    FRONT_ROUNDS = 200, /* R22 */
    SIM_CEILING = 100, /* R40 */
    K_LOSS = 0.5, /* R28 */
    FRONT_CLASSES = ['corvette', 'destroyer', 'frigate', 'cruiser', 'battleship'],
    ALL_CLASSES = FRONT_CLASSES.concat(['titan', 'kolos', 'modular', 'custom']),
    LEVELS = {corvette: 2, destroyer: 2, frigate: 3, cruiser: 3, battleship: 4, titan: 5, kolos: 5, modular: 5},
    NAMES = {corvette: 'Корвет', destroyer: 'Эсминец', frigate: 'Фрегат', cruiser: 'Крейсер', battleship: 'Линкор', titan: 'Титан', kolos: 'Колос', modular: 'Модульный', custom: 'Прочие типы'},
    CUSTOM_MAP = {small: 'corvette', medium: 'destroyer', large: 'cruiser'};

    const $ = id => document.getElementById(id);
    const node = (tag, text, cls) => {
        const e = document.createElement(tag);
        if (text != null)
            e.textContent = text;
        if (cls)
            e.className = cls;
        return e;
    };
    function mulberry32(seed) {
        let s = seed >>> 0;
        return () => {
            s = (s + 0x6D2B79F5) >>> 0;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    const ri = (rnd, a, b) => a + Math.floor(rnd() * (b - a + 1));

    /* ---------- R2/R5: мощь и диапазоны — производные пресетов ---------- */
    function classOf(t) {
        if (t.shipClass)
            return t.shipClass.replace(/^class:/, '');
        if (t.model === 'titan' || t.model === 'kolos' || t.model === 'modular')
            return t.model;
        return CUSTOM_MAP[t.model] || 'destroyer'; /* кастомные и легаси-флоты (P-I5) */
    }
    const levelOf = cls => LEVELS[cls] || 5; /* R3 */
    function powerOf(t) { /* R1 */
        return ((1 + t.attackMin) + (1 + t.defenseMin) + t.hp + (t.shield || 0)) * levelOf(classOf(t)) / 5;
    }

    /* ---------- R6-R12: инвентаризация стороны и сплит ---------- */
    function sideInventory(side, fleets) {
        const inv = {};
        for (const cls of ALL_CLASSES)
            inv[cls] = {total: 0, byFleet: new Map(), types: []};
        for (const id of side.fleetIds) {
            const f = fleets.find(x => String(x.id) === String(id));
            if (!f)
                continue;
            const rc = (window.CommanderRegistry && CommanderRegistry.resolveFleet) ? CommanderRegistry.resolveFleet(f) : null;
            const cmA = rc && rc.commander ? (rc.commander.attackBonus || 0) : 0,
            cmD = rc && rc.commander ? (rc.commander.defenseBonus || 0) : 0;
            for (const t of ENGINE.types(f)) {
                if (!t.count)
                    continue;
                const cls = classOf(t);
                inv[cls].total += t.count;
                inv[cls].byFleet.set(String(f.id), (inv[cls].byFleet.get(String(f.id)) || 0) + t.count);
                inv[cls].types.push({...t, cmA, cmD}); /* i6: бонусы Командира этого флота */
            }
        }
        return inv;
    }
    function quotas(inv) { /* R7/R8, фиксируются на бой — R12 */
        return {
            kolosQ: Math.floor(inv.kolos.total / 2),
            titanQ: Math.floor(inv.titan.total / 2)
        };
    }
    function autoSplit(inv) {
        const q = quotas(inv);
        const sim = {corvette: 0, destroyer: 0, frigate: 0, cruiser: 0, battleship: 0, titan: 0, kolos: 0, modular: 0, custom: 0};
        sim.modular = Math.min(inv.modular.total, q.kolosQ); /* R8: первым в квоту Колосса */
        sim.kolos = Math.max(0, Math.min(inv.kolos.total, q.kolosQ - sim.modular));
        sim.titan = Math.min(q.titanQ, inv.titan.total);
        let pool = Math.max(0, CANVAS_LIMIT - sim.titan - sim.kolos - sim.modular);
        sim.custom = Math.min(inv.custom.total, pool); /* P-I5: кастомные типы — в канвас */
        pool -= sim.custom;
        const crQ = Math.floor(pool * 8 / 12); /* R9 */
        sim.cruiser = Math.min(crQ, Math.floor(inv.cruiser.total / 2));
        sim.battleship = Math.min(pool - crQ, Math.floor(inv.battleship.total / 2));
        sim.battleship += Math.max(0, Math.min(inv.cruiser.total - sim.cruiser, (pool - crQ) - sim.battleship));
        const front = {},
        reserve = {};
        for (const cls of FRONT_CLASSES) { /* R10/R11: лёгкие — весь класс на фронт */
            front[cls] = inv[cls].total - sim[cls];
            reserve[cls] = 0;
        }
        front.custom = inv.custom.total - sim.custom;
        reserve.titan = inv.titan.total - sim.titan; /* R27 */
        reserve.kolos = inv.kolos.total - sim.kolos;
        reserve.modular = inv.modular.total - sim.modular;
        reserve.cruiser = front.cruiser; /* R27: фронтовая доля — источник резерва */
        reserve.battleship = front.battleship;
        return {sim, front, reserve};
    }
    function manualSplit(inv, manual) { /* ручной ввод канваса */
        const sim = {corvette: 0, destroyer: 0, frigate: 0, cruiser: 0, battleship: 0, titan: 0, kolos: 0, modular: 0, custom: 0};
        for (const cls of FRONT_CLASSES)
            sim[cls] = Math.max(0, Math.min(manual[cls] || 0, inv[cls].total));
        sim.titan = Math.max(0, Math.min(manual.titan || 0, inv.titan.total));
        sim.kolos = Math.max(0, Math.min(manual.kolos || 0, inv.kolos.total));
        sim.modular = Math.max(0, Math.min(manual.modular || 0, inv.modular.total));
        sim.custom = Math.max(0, Math.min(manual.custom || 0, inv.custom.total));
        const front = {},
        reserve = {};
        for (const cls of FRONT_CLASSES) {
            front[cls] = inv[cls].total - sim[cls];
            reserve[cls] = 0;
        }
        front.custom = inv.custom.total - sim.custom;
        reserve.titan = inv.titan.total - sim.titan;
        reserve.kolos = inv.kolos.total - sim.kolos;
        reserve.modular = inv.modular.total - sim.modular;
        reserve.cruiser = front.cruiser;
        reserve.battleship = front.battleship;
        return {sim, front, reserve};
    }

    /* ---------- R15: замещение ---------- */
    function pickFiller(live, targetCls, front) { /* R15.4: цепочка В1 */
        const tl = levelOf(targetCls);
        const cands = live.slice().sort((x, y) => {
            const d = Math.abs(levelOf(x) - tl) - Math.abs(levelOf(y) - tl);
            if (d)
                return d;
            const lv = levelOf(x) - levelOf(y); /* при равенстве — уровень ниже */
            if (lv)
                return lv;
            const cnt = (front[y] || 0) - (front[x] || 0); /* при равенстве — большая численность */
            if (cnt)
                return cnt;
            return FRONT_CLASSES.indexOf(x) - FRONT_CLASSES.indexOf(y); /* порядок пресетов */
        });
        return cands[0] || null;
    }
    function substitute(front) {
        const live = FRONT_CLASSES.filter(c => (front[c] || 0) > 0);
        const slots = {},
        borrowed = {};
        for (const cls of FRONT_CLASSES)
            slots[cls] = {
                holder: null,
                count: 0,
                pocket: 0
            };
        for (const cls of live) {
            slots[cls].holder = cls;
            slots[cls].count = front[cls];
        }
        for (const cls of FRONT_CLASSES)
            if (!slots[cls].holder) {
                const filler = pickFiller(live, cls, front);
                if (filler) { /* каскад отсутствий: недоступные исключаются, выбор продолжается */
                    slots[cls].holder = filler;
                    borrowed[filler] = (borrowed[filler] || 0) + 1;
                }
            }
        /* R15.5: заполнитель делит фронт поровну между своими слотами (остаток — по порядку) */
        for (const holder in borrowed) {
            const denom = 1 + borrowed[holder];
            let rest = front[holder] % denom;
            const base = Math.floor(front[holder] / denom);
            for (const cls of FRONT_CLASSES)
                if (slots[cls].holder === holder) {
                    slots[cls].pocket = base + (rest > 0 ? 1 : 0);
                    if (rest > 0)
                        rest--;
                    slots[cls].count = slots[cls].pocket;
                }
        }
        return slots;
    }

    /* ---------- R16-R24: противостояние фронтов ---------- */
    function slotStats(side, cls) { /* представитель класса — тип с наибольшей численностью */
        const holder = side.slots[cls].holder;
        if (!holder)
            return null;
        const pool = side.inv[holder];
        let best = null;
        for (const t of pool.types)
            if (!best || t.count > best.count)
                best = t;
        if (!best)
            return null;
        const cmA = best.cmA || 0,
        cmD = best.cmD || 0,
        rmin = Math.min(best.attackMin + cmA, best.attackMax),
        dmin = Math.min(best.defenseMin + cmD, best.defenseMax);
        return {
            rmin,
            rmax: best.attackMax,
            dmin,
            dmax: best.defenseMax,
            power: powerOf({...best, attackMin: rmin, defenseMin: dmin})
        }; /* i6: представитель играет с бонусом Командира своего флота */
    }
    function frontAliveOf(s) {
        return FRONT_CLASSES.reduce((n, c) => n + (s.slots[c].count > 0 ? 1 : 0), 0);
    }
    function frontPowerOf(s) {
        return FRONT_CLASSES.reduce((n, c) => {
            const st = s.slots[c];
            return n + Math.max(0, st.count) * (st.stats ? st.stats.power : 0);
        }, 0);
    }
    function frontDmgOf(attacker, cls, targetSlot, w) { /* R20+R21 */
        const st = targetSlot.stats,
        att = attacker.slots[cls].stats;
        if (!st || !att)
            return 0;
        const cap = Math.ceil(0.2 * targetSlot.count);
        if (cap <= 0)
            return 0;
        const base = Math.floor(attacker.slots[cls].count * (w / 5) * (att.power / st.power));
        return Math.min(Math.max(base, 1), cap); /* победившая пара бьёт минимум 1 — последний корабль уничтожаем */

    }
    function initFrontBattle(cfg, seed) { /* развёртка слотов без розыгрыша */
        const rnd = mulberry32(seed);
        const sides = cfg.sides;
        for (const s of sides) {
            s.slots = substitute(s.split.front);
            for (const cls of FRONT_CLASSES)
                s.slots[cls].stats = slotStats(s, cls);
        }
        return {
            sides,
            rnd,
            W: {A: 0, B: 0},
            winner: null,
            draw: false,
            finished: false,
            rounds: 0,
            trace: [],
            journal: [],
            deadSlots: {A: 0, B: 0}, /* правило 2: слоты, уничтоженные в бою */
            livePenalty: {A: 0, B: 0} /* живой штраф канвасу; при финале переходит в постоянный */
        };
    }
    function stepFrontBattle(st) { /* один раунд R17: пара бросков на параллель */
        if (st.finished)
            return null;
        const sides = st.sides;
        st.rounds++;
        const a0 = frontAliveOf(sides[0]),
        a1 = frontAliveOf(sides[1]);
        if (a0 === 0 && a1 === 0) { /* взаимная гибель — ничья через R22 */
            finalizeFront(st);
            return {round: st.rounds, mutual: true, W: {...st.W}};
        }
        if (a0 === 0 || a1 === 0) { /* R16: добивание авто-победами */
            st.W = endScore(sides);
            st.trace.push({
                round: st.rounds,
                W: {...st.W},
                auto: true
            });
            const rec = {round: st.rounds, auto: true, W: {...st.W}};
            st.journal.push(rec);
            finalizeFront(st);
            return rec;
        }
        let W = {A: 0, B: 0};
        const dealt = {A: {}, B: {}};
        const rolls = [];
        const preCounts = {A: {}, B: {}};
        for (const cls of FRONT_CLASSES) {
            preCounts.A[cls] = sides[0].slots[cls].count;
            preCounts.B[cls] = sides[1].slots[cls].count;
        }
        for (const cls of FRONT_CLASSES) { /* R17: пара бросков на параллель */
            const sa = sides[0].slots[cls],
            sb = sides[1].slots[cls];
            const statsA = sa.stats,
            statsB = sb.stats;
            const deadA = sa.count <= 0 || !statsA,
            deadB = sb.count <= 0 || !statsB;
            if (deadA || deadB) { /* правило 1: уничтоженный слот не бросает — авто-исход на параллели */
                if (deadA && !deadB) {
                    W.B++;
                    rolls.push({cls, auto: 'B'});
                } else if (deadB && !deadA) {
                    W.A++;
                    rolls.push({cls, auto: 'A'});
                } else
                    rolls.push({cls, auto: 'both'});
                continue;
            }
            const atkA = ri(st.rnd, statsA.rmin, statsA.rmax),
            defB = ri(st.rnd, statsB.dmin, statsB.dmax);
            const atkB = ri(st.rnd, statsB.rmin, statsB.rmax),
            defA = ri(st.rnd, statsA.dmin, statsA.dmax);
            const winA = atkA > defB,
            winB = atkB > defA;
            if (winA)
                W.A++;
            if (winB)
                W.B++;
            /* R19: урон из состояния на начало раунда, применяется одновременно */
            if (winA)
                dealt.B[cls] = frontDmgOf(sides[0], cls, sb, W.A);
            if (winB)
                dealt.A[cls] = frontDmgOf(sides[1], cls, sa, W.B);
            rolls.push({cls, atkA, defB, atkB, defA, winA, winB});
        }
        for (const k of ['A', 'B'])
            for (const cls in dealt[k])
                sides[k === 'A' ? 0 : 1].slots[cls].count = Math.max(0, sides[k === 'A' ? 0 : 1].slots[cls].count - dealt[k][cls]);
        for (const [si, tag] of [[0, 'A'], [1, 'B']]) /* правило 2: гибель слота в бою — живой штраф канвасу */
            for (const cls of FRONT_CLASSES)
                if (preCounts[tag][cls] > 0 && sides[si].slots[cls].count <= 0) {
                    st.deadSlots[tag] = (st.deadSlots[tag] || 0) + 1;
                    st.livePenalty[tag] = Math.min(5, (st.livePenalty[tag] || 0) + 1);
                    console.info('[front-battle] Слот ' + NAMES[cls] + ' стороны ' + tag + ' уничтожен → штраф канваса −' + st.livePenalty[tag] + ' к нижним границам атаки/защиты (макс −5)');
                }
        st.W = {...W};
        const counts = {A: countSnapshot(sides[0]), B: countSnapshot(sides[1])};
        st.trace.push({round: st.rounds, W: {...W}, counts});
        const rec = {
            round: st.rounds,
            W: {...W},
            counts,
            rolls: rolls.map(r => ({
                cls: r.cls,
                A: {atk: r.atkA, def: r.defB, win: r.winA, dmg: dealt.B[r.cls] || 0, after: Math.max(0, sides[1].slots[r.cls].count)},
                B: {atk: r.atkB, def: r.defA, win: r.winB, dmg: dealt.A[r.cls] || 0, after: Math.max(0, sides[0].slots[r.cls].count)}
            }))
        };
        st.canvasBonus = {A: Math.max(0, W.A - W.B), B: Math.max(0, W.B - W.A)}; /* FB-2: перевес этого раунда = бонус канвасу */
        st.journal.push(rec);
        if (st.rounds >= FRONT_ROUNDS) /* R22: лимит раундов */
            finalizeFront(st);
        return rec;
    }
    function finalizeFront(st) { /* R22: сравнение мощи; R25: штрафы; P-I3: модификаторы */
        if (st.finished)
            return;
        st.finished = true;
        st.canvasBonus = null; /* FB-2: фронт завершён — временный бонус сгорает */
        const pa = frontPowerOf(st.sides[0]),
        pb = frontPowerOf(st.sides[1]);
        if (pa > pb)
            st.winner = 'A';
        else if (pb > pa)
            st.winner = 'B';
        else
            st.draw = true;
        if (st.winner) {
            const finalW = endScore(st.sides);
            const lost = st.winner === 'A' ? 'B' : 'A';
            finalW[st.winner] = Math.max(finalW[st.winner], 1);
            finalW[lost] = 0;
            st.W = finalW;
        }
        /* R25: послотная атрибуция — −1 за каждый слот, уничтоженный в бою (потолок −5) */
        st.penalty = {
            A: Math.min(5, st.deadSlots ? st.deadSlots.A : 0),
            B: Math.min(5, st.deadSlots ? st.deadSlots.B : 0)
        };
        const diff = Math.abs(st.W.A - st.W.B);
        st.mods = {
            A: {
                mult: st.draw ? 1 : (st.winner === 'B' ? Math.max(0, 1 - 0.2 * diff) : 1),
                penalty: st.penalty.A
            },
            B: {
                mult: st.draw ? 1 : (st.winner === 'A' ? Math.max(0, 1 - 0.2 * diff) : 1),
                penalty: st.penalty.B
            }
        };
    }
    function runFrontBattle(cfg, seed) { /* мгновенный прогон — обёртка для тестов и экспорта */
        const st = initFrontBattle(cfg, seed);
        for (let i = 0; i <= FRONT_ROUNDS; i++) {
            if (st.finished)
                break;
            stepFrontBattle(st);
        }
        if (!st.finished)
            finalizeFront(st);
        return frontResultOf(st);
    }
    function frontResultOf(st) {
        return {
            W: {...st.W},
            winner: st.winner,
            draw: st.draw,
            rounds: st.rounds,
            penalty: st.penalty,
            mods: st.mods,
            slots: {
                A: st.sides[0].slots,
                B: st.sides[1].slots
            },
            trace: st.trace.length > 24 ? st.trace.slice(0, 12).concat(st.trace.slice(-12)) : st.trace
        };
    }
    function countSnapshot(s) {
        const o = {};
        for (const cls of FRONT_CLASSES)
            o[cls] = s.slots[cls].count;
        return o;
    }
    function endScore(sides) { /* R18: авто-победы входят в счёт */
        const w = {
            A: 0,
            B: 0
        };
        for (const cls of FRONT_CLASSES) {
            const a = sides[0].slots[cls].count > 0,
            b = sides[1].slots[cls].count > 0;
            if (a && !b)
                w.A++;
            if (b && !a)
                w.B++;
        }
        return w;
    }

    /* ---------- R24/R25: модификаторы характеристик канваса ---------- */
    function applyMods(t, mod) {
        const m = mod.mult;
        if (m < 1) {
            t.attackMax = Math.max(t.attackMin, Math.round(t.attackMax * m));
            t.defenseMax = Math.max(t.defenseMin, Math.round(t.defenseMax * m));
        }
        if (mod.penalty > 0) { /* P-I2: штраф срезает нижние границы (правило 2) */
            t.attackMin = Math.max(0, t.attackMin - mod.penalty);
            t.defenseMin = Math.max(0, t.defenseMin - mod.penalty);
            t.fbPenalty = mod.penalty;
        }
        return t;
    }

    /* ---------- усечение флотов до канвасной доли ---------- */
    function distribute(total, weights) { /* целочисленное распределение по весам */
        const keys = [...weights.keys()],
        sum = [...weights.values()].reduce((a, b) => a + b, 0) || 1;
        const out = new Map();
        let rest = total,
        acc = 0;
        for (const k of keys) {
            const exact = total * weights.get(k) / sum,
            give = Math.min(rest, Math.floor(exact));
            out.set(k, give);
            rest -= give;
            acc += exact - give;
        }
        for (const k of keys) {
            if (rest <= 0)
                break;
            out.set(k, out.get(k) + 1);
            rest--;
        }
        return out;
    }
    function trimRoster(sideEntry, fleets, mods) {
        const copy = [],
        typeMap = new Map();
        const clsCanvas = sideEntry.split.sim;
        const byClass = new Map(); /* cls -> [{type, fleet}] */
        for (const id of sideEntry.side.fleetIds) {
            const orig = fleets.find(x => String(x.id) === String(id));
            if (!orig)
                continue;
            const f = JSON.parse(JSON.stringify(orig));
            if (f.shipTypes) {
                for (const t of f.shipTypes) {
                    const cls = classOf(t);
                    if (!byClass.has(cls))
                        byClass.set(cls, []);
                    byClass.get(cls).push({type: t, fleet: f});
                }
            }
            copy.push(f);
        }
        for (const cls of ALL_CLASSES) { /* распределение канвасной доли по типам класса */
            const items = byClass.get(cls);
            if (!items || !items.length)
                continue;
            const weights = new Map(items.map((it, i) => [i, it.type.count || 1]));
            const shares = distribute(clsCanvas[cls] || 0, weights);
            for (const [i, n] of shares) {
                const it = items[i];
                it.type.count = n;
                applyMods(it.type, mods);
                typeMap.set(it.type.id, {
                    cls,
                    typeName: it.type.name,
                    hp: it.type.hp,
                    shield: it.type.shield,
                    fleetId: it.fleet.id
                });
            }
        }
        /* легаси-флоты без shipTypes */
        for (const f of copy) {
            if (f.shipTypes)
                continue;
            f.count = Math.min(f.count || 0, clsCanvas.destroyer || 0);
            typeMap.set('legacy:' + f.id, {
                cls: 'destroyer',
                typeName: f.name || 'Флот',
                hp: f.hp || 4,
                shield: f.shield || 2,
                fleetId: f.id
            });
        }
        return {
            fleets: copy,
            typeMap
        };
    }
    function fixDeployment(side, trimmed) { /* развёртка под усечённый состав: ≥30% в Столкновении */
        const dep = JSON.parse(JSON.stringify(side.deployment || []));
        const byFleet = new Map();
        for (const f of trimmed.fleets)
            byFleet.set(String(f.id), f.shipTypes ? f.shipTypes.reduce((n, t) => n + (t.count || 0), 0) : (f.count || 0));
        for (const e of dep) {
            const n = byFleet.get(String(e.fleetId)) || 0;
            e.centerCount = Math.min(e.centerCount || 0, n);
        }
        const total = [...byFleet.values()].reduce((a, b) => a + b, 0);
        let need = Math.ceil(total * 0.3) - dep.reduce((n, e) => n + e.centerCount, 0);
        for (const e of dep) {
            if (need <= 0)
                break;
            const n = byFleet.get(String(e.fleetId)) || 0,
            free = n - e.centerCount;
            if (free > 0) {
                const add = Math.min(free, need);
                e.centerCount += add;
                need -= add;
            }
        }
        return dep;
    }

    /* ---------- обёртки движка ---------- */
    const origCreate = ENGINE.createBattle.bind(ENGINE);
    const origNext = ENGINE.nextRound.bind(ENGINE);
    const contexts = new WeakMap();
    let pending = null,
    arming = false,
    lastCtx = null;

    ENGINE.createBattle = function (options) {
        try {
            return makeBattle(options);
        } catch (e) {
            console.error('[front-battle] Ошибка создания боя — старт не состоялся:', e);
            throw e;
        }
    };
    function makeBattle(options) {
        const {
            fleets,
            sides,
            seed = 1
        } = options;
        let cfg = pending;
        pending = null;
        if (!sides || sides.length !== 2) {
            console.warn('[front-battle] Механика фронтов рассчитана на 2 стороны — бой идёт без фронта.');
            return origCreate(options);
        }
        if (!cfg) { /* старт в обход панели — автосплит */
            cfg = {
                sides: sides.map(s => ({
                    side: s,
                    inv: sideInventory(s, fleets),
                    split: null,
                    manual: null
                }))
            };
            for (const e of cfg.sides)
                e.split = autoSplit(e.inv);
        }
        const frontState = initFrontBattle(cfg, seed);
        const trimmedSides = [],
        trimmedFleets = [],
        typeMaps = [];
        for (let i = 0; i < 2; i++) {
            const e = cfg.sides[i],
            t = trimRoster(e, fleets, {mult: 1, penalty: 0}); /* нейтральные моды до финала фронта */
            trimmedFleets.push(...t.fleets);
            typeMaps.push(t.typeMap);
            trimmedSides.push({
                ...JSON.parse(JSON.stringify(e.side)),
                deployment: fixDeployment(e.side, t)
            });
        }
        const result = origCreate({
            ...options,
            fleets: trimmedFleets,
            sides: trimmedSides
        });
        const ctx = {
            plan: cfg,
            front: null, /* заполняется при финале фронта */
            frontState,
            frontDone: false,
            frontJournal: [],
            canvasRounds: 0,
            modsPending: null,
            modsApplied: false,
            typeMaps,
            quotas: {
                A: quotas(cfg.sides[0].inv),
                B: quotas(cfg.sides[1].inv)
            },
            reserve: {
                A: {
                    ...cfg.sides[0].split.reserve
                },
                B: {
                    ...cfg.sides[1].split.reserve
                }
            },
            frontNow: {
                A: {
                    ...cfg.sides[0].split.front
                },
                B: {
                    ...cfg.sides[1].split.front
                }
            },
            pause: {
                A: 3, /* R28: финальное значение выставляется при финале фронта */
                B: 3
            },
            counter: {
                A: 0,
                B: 0
            },
            lastAlive: {
                A: null,
                B: null
            },
            pendingLoss: {
                A: emptyLoss(),
                B: emptyLoss()
            },
            extras: {
                A: [],
                B: []
            }, /* R26: обнуление фронта вводом */
            injected: {
                A: emptyLoss(),
                B: emptyLoss()
            },
            injectedLog: []
        };
        ctx.sideIds = [trimmedSides[0].id, trimmedSides[1].id];
        ctx.rein = {A: {pause: 3, acc: emptyLoss()}, B: {pause: 3, acc: emptyLoss()}}; /* R28 */
        ctx.reinUnlock = {A: false, B: false};
        ctx.frontWins = {A: 0, B: 0};
        ctx.uid = 0;
        saveTemplates(result, ctx); /* R34: образы классов на старте боя */
        try {
            const lookupInit = buildTypeLookup(result, ctx.typeMaps, ctx.sideIds);
            ctx.lastAlive.A = classAlive(result, ctx.sideIds[0], lookupInit);
            ctx.lastAlive.B = classAlive(result, ctx.sideIds[1], lookupInit);
        } catch (e) {
            console.error('[front-battle] Не удалось инициализировать lastAlive:', e);
        }
        contexts.set(result, ctx);
        lastCtx = ctx;
        console.info('[front-battle] Битва фронтов создана — раунды фронта играются кнопкой «Проиграть следующий раунд». Подкрепления (R28): ввод после первых потерь с паузой.');
        return result;
    };
    function emptyLoss() {
        const o = {};
        for (const cls of ALL_CLASSES)
            o[cls] = 0;
        return o;
    }
    function buildTypeLookup(state, typeMaps, sideIds) { /* typeId -> {cls, side} */
        const map = new Map();
        for (const u of state.units)
            if (u.typeId && !map.has(u.typeId + '|' + u.sideId))
                map.set(u.typeId + '|' + u.sideId, typeMaps[sideIds.indexOf(u.sideId)]?.get(u.typeId) || null);
        return map;
    }

    /* ---------- R9/R27: точные формулы автосплита (единая доля пула) ---------- */
    autoSplit = function (inv) {
        const q = quotas(inv);
        const sim = {corvette: 0, destroyer: 0, frigate: 0, cruiser: 0, battleship: 0, titan: 0, kolos: 0, modular: 0, custom: 0};
        sim.modular = Math.min(inv.modular.total, q.kolosQ); /* R8: Модульный первым в квоту Колосса */
        sim.kolos = Math.max(0, Math.min(inv.kolos.total, q.kolosQ - sim.modular));
        sim.titan = Math.min(q.titanQ, inv.titan.total);
        let pool = Math.max(0, CANVAS_LIMIT - sim.titan - sim.kolos - sim.modular);
        sim.custom = Math.min(inv.custom.total, pool); /* P-I5: кастомные типы — в канвас */
        pool -= sim.custom;
        const share = Math.floor(pool / 12); /* R9: единая доля пула */
        sim.cruiser = Math.min(share * 8, Math.floor(inv.cruiser.total / 2));
        let bs = Math.min(share * 4, Math.floor(inv.battleship.total / 2));
        bs += Math.max(0, Math.min(inv.cruiser.total - sim.cruiser, pool - share * 8 - bs)); /* перелив Крейсеров */
        sim.battleship = bs;
        const front = {}, reserve = {};
        for (const cls of FRONT_CLASSES) { /* R10/R11: лёгкие — весь класс на фронт */
            front[cls] = inv[cls].total - sim[cls];
            reserve[cls] = 0;
        }
        front.custom = inv.custom.total - sim.custom;
        reserve.titan = inv.titan.total - sim.titan; /* R27 */
        reserve.kolos = inv.kolos.total - sim.kolos;
        reserve.modular = inv.modular.total - sim.modular;
        reserve.cruiser = front.cruiser; /* R27: фронтовая доля — источник резерва */
        reserve.battleship = front.battleship;
        return {sim, front, reserve};
    };

    /* ---------- R7/R8/R30/R6: клампы ручного состава ---------- */
    function squeeze(sim) { /* пропорциональное сжатие до лимита 3000 (R6) */
        const keys = ALL_CLASSES.filter(c => sim[c] > 0);
        const total = keys.reduce((n, c) => n + sim[c], 0);
        if (total <= CANVAS_LIMIT)
            return;
        const cut = distribute(total - CANVAS_LIMIT, new Map(keys.map(c => [c, sim[c]])));
        for (const [c, k] of cut)
            sim[c] -= k;
    }
    manualSplit = function (inv, manual) {
        const q = quotas(inv);
        const sim = {corvette: 0, destroyer: 0, frigate: 0, cruiser: 0, battleship: 0, titan: 0, kolos: 0, modular: 0, custom: 0};
        for (const cls of ALL_CLASSES)
            sim[cls] = Math.max(0, Math.floor(Number(manual && manual[cls]) || 0));
        for (const cls of ['corvette', 'destroyer', 'frigate', 'cruiser', 'battleship', 'custom'])
            sim[cls] = Math.min(sim[cls], inv[cls].total);
        sim.titan = Math.min(sim.titan, q.titanQ); /* R7/R30 */
        sim.modular = Math.min(sim.modular, q.kolosQ); /* R8 */
        sim.kolos = Math.min(sim.kolos, Math.max(0, q.kolosQ - sim.modular));
        squeeze(sim);
        const front = {}, reserve = {};
        for (const cls of FRONT_CLASSES) {
            front[cls] = inv[cls].total - sim[cls];
            reserve[cls] = 0;
        }
        front.custom = inv.custom.total - sim.custom;
        reserve.titan = inv.titan.total - sim.titan;
        reserve.kolos = inv.kolos.total - sim.kolos;
        reserve.modular = inv.modular.total - sim.modular;
        reserve.cruiser = front.cruiser;
        reserve.battleship = front.battleship;
        return {sim, front, reserve};
    };

    /* ---------- R27-R34: резерв и ввод подкреплений (i12/i13) ---------- */
    const INJECT_ORDER = ['modular', 'titan', 'kolos', 'cruiser', 'battleship']; /* R31 */
    const LIGHT_CLASSES = ['corvette', 'destroyer', 'frigate'];
    function unitClsOf(u, lookup) {
        const info = lookup && lookup.get(u.typeId + '|' + u.sideId);
        return (info && info.cls) || u.fbCls || 'destroyer';
    }
    function classAlive(state, sideId, lookup) {
        const counts = {};
        for (const cls of ALL_CLASSES)
            counts[cls] = 0;
        for (const u of state.units)
            if (u.sideId === sideId && u.hp > 0 && !u.escaped)
                counts[unitClsOf(u, lookup)]++;
        return counts;
    }
    function penalizeClass(state, ctx, tag, cls, lookup) {
        const si = tag === 'B' ? 1 : 0;
        for (const u of state.units)
            if (u.sideId === ctx.sideIds[si] && u.hp > 0 && unitClsOf(u, lookup) === cls) {
                u.attackMax = Math.max(u.attackMin, u.attackMax - 1);
                u.defenseMax = Math.max(u.defenseMin, u.defenseMax - 1);
            }
    }
    function saveTemplates(result, ctx) { /* R34: образы классов на старте боя */
        const lookup = buildTypeLookup(result, ctx.typeMaps, ctx.sideIds);
        ctx.templates = {A: {}, B: {}};
        for (let si = 0; si < 2; si++) {
            const tag = si ? 'B' : 'A';
            for (const u of result.units || []) {
                if (u.sideId !== ctx.sideIds[si])
                    continue;
                const cls = unitClsOf(u, lookup);
                if (!ctx.templates[tag][cls])
                    ctx.templates[tag][cls] = JSON.parse(JSON.stringify(u));
            }
        }
    }
    function makeUnitFromTemplate(tmpl, ctx, si, cls) {
        const u = JSON.parse(JSON.stringify(tmpl));
        ctx.uid = (ctx.uid || 0) + 1;
        u.id = 'fbinj-' + ctx.sideIds[si] + '-' + cls + '-' + ctx.uid;
        u.hp = u.maxHp;
        u.shield = u.maxShield;
        u.forceShield = 0;
        u.quietRounds = 0;
        u.rearTraitTriggered = false;
        u.withdrawn = false;
        u.escaped = false;
        u.rearTurns = 0;
        u.aiRetreat = false;
        u.centerEntryRound = null;
        u.emergencyReentryRound = null;
        u.position = 'center'; /* ввод в Столкновение */
        if (Array.isArray(u.modules))
            for (const m of u.modules)
                m.hp = m.maxHp;
        return u;
    }
    function freshTemplate(ctx, input, si, cls, lookup) { /* R34: живой представитель > сохранённый образ */
        const tag = si ? 'B' : 'A';
        for (const u of input.units)
            if (u.sideId === ctx.sideIds[si] && u.hp > 0 && !u.escaped && unitClsOf(u, lookup) === cls)
                return JSON.parse(JSON.stringify(u));
        return ctx.templates[tag][cls] || null;
    }
    function padSnapshots(state, added) { /* исторические раунды дозаполняются — перемотка не падает */
        const n = added.length;
        if (!n)
            return;
        const padArr = (arr, val) => Array.isArray(arr) ? arr.concat(added.map(u => typeof val === 'function' ? val(u) : val)) : arr;
        if (Array.isArray(state.roundSummaries))
            state.roundSummaries = state.roundSummaries.map(s => ({
                ...s,
                unitZones: padArr(s.unitZones, 'center'),
                unitHp: padArr(s.unitHp, u => u.hp),
                unitShield: padArr(s.unitShield, u => u.shield),
                unitModuleHp: padArr(s.unitModuleHp, u => u.modules ? u.modules.map(m => m.hp) : null),
                unitWithdrawn: padArr(s.unitWithdrawn, false),
                unitEscaped: padArr(s.unitEscaped, false),
                unitRearTurns: padArr(s.unitRearTurns, 0),
                unitQuiet: padArr(s.unitQuiet, 0),
                unitForceShield: padArr(s.unitForceShield, 0),
                unitRearTraitTriggered: padArr(s.unitRearTraitTriggered, false),
                unitCenterEntryRound: padArr(s.unitCenterEntryRound, null),
                unitEmergencyReentryRound: padArr(s.unitEmergencyReentryRound, null)
            }));
        if (Array.isArray(state.initialUnitZones))
            state.initialUnitZones = state.initialUnitZones.concat(added.map(() => 'center'));
    }
    function injectUnits(input, ctx, si, cls, give, lookup) {
        const tag = si ? 'B' : 'A';
        const made = [];
        for (let k = 0; k < give; k++) {
            const tmpl = freshTemplate(ctx, input, si, cls, lookup);
            if (!tmpl) {
                console.error('[front-battle] Ввод подкрепления стороны ' + (si + 1) + ': нет шаблона класса ' + NAMES[cls] + ' — ввод прерван');
                break;
            }
            made.push(makeUnitFromTemplate(tmpl, ctx, si, cls));
        }
        if (!made.length)
            return 0;
        input.units.push(...made);
        padSnapshots(input, made);
        ctx.reserve[tag][cls] = Math.max(0, (ctx.reserve[tag][cls] || 0) - made.length);
        ctx.frontNow[tag][cls] = Math.max(0, (ctx.frontNow[tag][cls] || 0) - made.length); /* R33 */
        const split = ctx.plan && ctx.plan.sides[si] && ctx.plan.sides[si].split;
        if (split && split.front)
            split.front[cls] = Math.max(0, (split.front[cls] || 0) - made.length);
        if (!ctx.frontDone && ctx.frontState) {
            const slot = ctx.frontState.sides[si].slots[cls];
            if (slot && slot.count > 0) {
                slot.count = Math.max(0, slot.count - made.length);
                console.info('[front-battle] R33: фронт стороны ' + (si + 1) + ' уменьшен на ' + made.length + ' × ' + NAMES[cls]);
            }
        }
        if ((ctx.reserve[tag][cls] || 0) <= 0 && !ctx.extras[tag][cls]) {
            ctx.extras[tag][cls] = true; /* R26: обнулённый вводом фронт — дополнительный штраф */
            penalizeClass(input, ctx, tag, cls, lookup);
        }
        console.info('[front-battle] Ввод подкрепления стороны ' + (si + 1) + ': ' + NAMES[cls] + ' ×' + made.length + ' — новые корабли на канвасе');
        ctx.injectedLog.push({round: (input.completedRounds || 0) + 1, side: tag, cls, amount: made.length});
        return made.length;
    }
    function registerFrontRound(ctx, rec) { /* R28: победа во фронте сокращает паузу; ничья не двигает */
        if (!ctx || !rec || rec.mutual || !rec.W)
            return;
        const win = rec.W.A > rec.W.B ? 'A' : rec.W.B > rec.W.A ? 'B' : null;
        if (!win)
            return;
        ctx.frontWins[win] = (ctx.frontWins[win] || 0) + 1;
        if (ctx.reinUnlock[win] && ctx.rein[win].pause > 0) {
            ctx.rein[win].pause = Math.max(0, ctx.rein[win].pause - 1);
            console.info('[front-battle] Победа во фронте стороны ' + (win === 'A' ? 1 : 2) + ' — пауза подкрепления сокращена до ' + ctx.rein[win].pause);
        }
    }
    function reinLabel(ctx, tag) {
        const R = ctx.rein && ctx.rein[tag];
        if (!R)
            return '—';
        if (!ctx.reinUnlock[tag])
            return 'ожидает первых потерь (R28)';
        if (R.pause > 0)
            return 'пауза R28 — до ввода ' + R.pause + ' раунд(ов)';
        const total = ALL_CLASSES.reduce((n, c) => n + (R.acc[c] || 0), 0);
        if (total <= 0)
            return 'доступно — ожидает потерь';
        return 'доступно — спрос ' + Math.ceil(total * K_LOSS);
    }
    function waterfill(demand, caps, freePool) { /* R31: при нехватке мест — пропорционально спросу */
        const out = {};
        for (const c of INJECT_ORDER)
            out[c] = 0;
        const act = INJECT_ORDER.filter(c => demand[c] > 0 && caps[c] > 0);
        let budget = Math.max(0, freePool);
        const sumD = act.reduce((n, c) => n + demand[c], 0);
        for (const c of act) {
            if (budget <= 0)
                break;
            const give = Math.min(Math.floor(budget * demand[c] / sumD), caps[c], demand[c], budget);
            out[c] = give;
            budget -= give;
        }
        for (const c of INJECT_ORDER) { /* остаток округлений — по порядку R31 */
            if (budget <= 0)
                break;
            const give = Math.min(budget, caps[c] - out[c], demand[c] - out[c]);
            if (give > 0) {
                out[c] += give;
                budget -= give;
            }
        }
        return out;
    }
    function finalizeState(state, ctx, reason) {
        const lookup = buildTypeLookup(state, ctx.typeMaps, ctx.sideIds);
        let pa = 0, pb = 0;
        for (const u of state.units) {
            if (u.hp <= 0 || u.escaped)
                continue;
            const info = lookup.get(u.typeId + '|' + u.sideId);
            const level = info ? (LEVELS[info.cls] || 5) : 5;
            const p = ((1 + u.attackMin) + (1 + u.defenseMin) + u.hp + (u.shield || 0)) * level / 5;
            if (u.sideId === ctx.sideIds[0])
                pa += p;
            else
                pb += p;
        }
        let winner = null;
        if (pa > pb)
            winner = 'A';
        else if (pb > pa)
            winner = 'B';
        if (winner) {
            const sideId = ctx.sideIds[winner === 'A' ? 0 : 1];
            const side = (state.sides || []).find(s => s.id === sideId);
            state.winnerId = sideId;
            state.winnerName = side ? side.name : (winner === 'A' ? 'Сторона A' : 'Сторона B');
        } else {
            state.winnerId = null;
            state.winnerName = 'Ничья';
        }
        state.finished = true;
        ctx.finalInfo = {reason, winner, power: {A: pa, B: pb}};
        for (const fr of state.fleetResults || [])
            fr.disposition = fr.sideId === state.winnerId ? 'Победитель' : state.winnerId === null ? 'Ничья' : 'Сбежали / сдались';
    }
    const headCreate = ENGINE.createBattle;
    ENGINE.createBattle = function (options) { /* перевод отложенного ручного состава в полный cfg */
        if (pending && pending.manualSides && options.sides && options.sides.length === 2) {
            const sidesCfg = options.sides.map((s, i) => {
                const inv = sideInventory(s, options.fleets),
                man = pending.manualSides[i];
                return {side: s, inv, split: man ? manualSplit(inv, man) : autoSplit(inv), manual: man || null};
            });
            pending = {sides: sidesCfg};
        }
        const result = headCreate.call(this, options);
        if (floatBtn)
            floatBtn.hidden = !contexts.get(result);
        return result;
    };
    /* ---------- разморозка состояния движка (копии для мутаций) ---------- */
    function unfreezeState(st) {
        return {
            ...st,
            units: (st.units || []).map(u => ({...u, modules: Array.isArray(u.modules) ? u.modules.map(m => ({...m})) : u.modules})),
            sides: (st.sides || []).map(s => ({...s})),
            scores: (st.scores || []).map(s => ({...s})),
            fleetResults: (st.fleetResults || []).map(f => ({...f}))
        };
    }
    /* ---------- финал фронта в контексте боя ---------- */
    function completeFront(ctx, st) {
        if (ctx.frontDone)
            return;
        ctx.frontDone = true;
        ctx.front = frontResultOf(st);
        ctx.frontJournal = st.journal;
        if (!ctx.canvasFinished) /* канвас ещё идёт — моды P-I3 запекаются */
            ctx.modsPending = st.mods;
        console.info('[front-battle] Фронт завершён за', st.rounds, 'раундов. Счёт', st.W, 'победитель:', st.winner || 'ничья');
        console.info('[front-battle] Подкрепления (R28): A — ' + reinLabel(ctx, 'A') + ' · B — ' + reinLabel(ctx, 'B'));
		        console.info('[front-battle] ' + modsLine(st));

        if (!panel.hidden)
            renderPanel();
        renderFrontLog();
    }
    function catchUpFront(ctx, previous) { /* фронт обязан сыграть раунд N перед канвасным N */
        const st = ctx.frontState;
        if (!st)
            return;
        const target = (previous.completedRounds || 0) + 1;
        while (!st.finished && st.rounds < target) {
            const rec = stepFrontBattle(st);
            registerFrontRound(ctx, rec); /* R28 */
            ctx.frontJournal = st.journal;
            if (rec) {
                for (const line of roundLines(rec))
                    console.info('[front-battle] ' + line);
            } else
                break;
            if (st.finished)
                completeFront(ctx, st);
        }
    }
    /* ---------- журнал атак фронта ---------- */
    function roundLines(rec) {
        if (rec.mutual)
            return ['Раунд ' + rec.round + ' — взаимная гибель фронтов: ничья'];
        if (rec.auto)
            return ['Раунд ' + rec.round + ' — добивание: авто-победы по живым параллелям, счёт A ' + rec.W.A + ' — ' + rec.W.B + ' B'];
        const lines = ['Раунд ' + rec.round + ' — счёт: A ' + rec.W.A + ' — ' + rec.W.B + ' B'];
        for (const r of rec.rolls) {
            if (r.auto) { /* правило 1: уничтоженный слот не бросает */
                lines.push(NAMES[r.cls] + (r.auto === 'both' ? ': оба слота уничтожены — авто-поражение обеим сторонам (бросков нет)' : ': слот стороны ' + (r.auto === 'A' ? 'B' : 'A') + ' уничтожен — авто-победа стороны ' + r.auto + ' (бросков нет)'));
                continue;
            }
            for (const tag of ['A', 'B']) {
                const e = r[tag];
                if (!e || !isFinite(e.atk)) {
                    lines.push(tag + ' · ' + NAMES[r.cls] + ': слот без представителя — без броска');
                    continue;
                }
                lines.push(tag + ' · ' + NAMES[r.cls] + ': атака ' + e.atk + ' против защиты ' + e.def + ' → ' + (e.win ? 'ПОБЕДА' : 'поражение') + (e.win ? ' · урон ' + e.dmg + ', у противника осталось ' + e.after : ''));
            }
        }
        return lines;
    }
    function consoleFrontLog(rec) {
        for (const line of roundLines(rec))
            console.info('[front-battle] ' + line);
    }
	    function modsLine(st) { /* текущие бонусы обеих сторон — для журнала */
        if (st && !st.finished) {
            const parts = [];
            const bon = st.canvasBonus || {A: 0, B: 0};
            for (const tag of ['A', 'B'])
                if (bon[tag] > 0)
                    parts.push('сторона ' + tag + ': +' + bon[tag] + ' к нижним порогам атаки/защиты на ближайший раунд канваса');
            const pen = st.livePenalty || {A: 0, B: 0};
            if (pen.A || pen.B)
                parts.push('штраф канваса: A −' + pen.A + ' · B −' + pen.B + ' за уничтоженные слоты (макс −5)');
            if (parts.length)
                return 'Бонусы: ' + parts.join(' · ');
        }
        if (!st || !st.finished || !st.mods)
            return 'Бонусы: нейтральные — фронт ещё сражается';
        const fmt = tag => {
            const m = st.mods[tag];
            return tag + ': множитель ×' + m.mult.toFixed(2) + ', штраф −' + m.penalty + ' к нижним границам';
        };
        return 'Бонусы: ' + fmt('A') + ' · ' + fmt('B');
    }

    function renderFrontLog() { /* журнал фронта в боевом логе — восстанавливается после пересборки лога */
        const host = $('battle-log');
        if (!host || !lastCtx)
            return;
        const old = host.querySelector('.fb-journal');
        if (old)
            old.remove();
        const st = lastCtx.frontState;
        const journal = (lastCtx.frontJournal && lastCtx.frontJournal.length) ? lastCtx.frontJournal : (st && st.journal);
        if (!journal || !journal.length)
            return;
        const det = node('details', null, 'fb-journal');
        det.open = true;
        det.append(node('summary', 'Журнал битвы фронтов · раунд ' + (st ? st.rounds : 0) + ' из 200' + (st && st.finished ? ' — фронт завершён' : '')));
                det.append(node('div', modsLine(st), 'fb-jline'));
        det.append(node('div', 'Подкрепления (R28): A — ' + reinLabel(lastCtx, 'A') + ' · B — ' + reinLabel(lastCtx, 'B'), 'fb-jline'));

		for (const rec of journal.slice(-12))
            for (const line of roundLines(rec))
                det.append(node('div', line, 'fb-jline'));
        host.append(det);
        host.scrollTop = host.scrollHeight;
    }
    ENGINE.nextRound = function (previous, opts) {
        const ctx = contexts.get(previous);
        if (!ctx)
            return origNext(previous, opts);
        catchUpFront(ctx, previous);
        let input = previous;
        if (ctx.modsPending && !ctx.modsApplied && !previous.finished) { /* P-I3: моды запекаются в копию состояния */
            input = unfreezeState(previous);
            ctx.modsApplied = true;
            for (let si = 0; si < 2; si++)
                for (const u of input.units)
                    if (u.sideId === ctx.sideIds[si])
                        applyMods(u, ctx.modsPending[si ? 'B' : 'A']);
            ctx.modsPending = null;
        }
        let injectedThisCall = false;
        if (!previous.finished) {
            const lookup = buildTypeLookup(previous, ctx.typeMaps, ctx.sideIds);
            for (let si = 0; si < 2; si++) {
                const tag = si ? 'B' : 'A';
                const R = ctx.rein[tag];
                if (!ctx.reinUnlock[tag])
                    continue; /* R28: ожидает первых потерь */
                if (R.pause > 0) {
                    R.pause--;
                    console.info('[front-battle] Подкрепление стороны ' + (si + 1) + ': до ввода ' + R.pause + ' раунд(ов) (R28)');
                    continue;
                }
                const acc = R.acc;
                const totalLoss = ALL_CLASSES.reduce((n, c) => n + (acc[c] || 0), 0);
                if (totalLoss <= 0)
                    continue;
                let lightAcc = 0;
                for (const c of LIGHT_CLASSES)
                    lightAcc += acc[c] || 0;
                const demand = {};
                for (const c of INJECT_ORDER)
                    demand[c] = Math.ceil((acc[c] || 0) * K_LOSS); /* R29 */
                const extra = Math.ceil(lightAcc * K_LOSS);
                if (extra > 0) { /* лёгкие потери создают спрос на тяжёлые — распределение по R31 */
                    const sumD = INJECT_ORDER.reduce((n, c) => n + demand[c], 0);
                    let budget = extra;
                    if (sumD > 0) {
                        for (const c of INJECT_ORDER) {
                            const give = Math.floor(budget * demand[c] / sumD);
                            demand[c] += give;
                            budget -= give;
                        }
                    }
                    for (const c of INJECT_ORDER) {
                        if (budget <= 0)
                            break;
                        demand[c]++;
                        budget--;
                    }
                }
                const rest = INJECT_ORDER.reduce((n, c) => n + demand[c], 0);
                if (rest <= 0)
                    continue;
                const alive = classAlive(previous, ctx.sideIds[si], lookup);
                const freePool = Math.max(0, CANVAS_LIMIT - ALL_CLASSES.reduce((n, c) => n + (alive[c] || 0), 0));
                const caps = {};
                for (const cls of INJECT_ORDER) {
                    let cap;
                    if (cls === 'titan')
                        cap = Math.min(ctx.reserve[tag].titan || 0, Math.max(0, ctx.quotas[tag].titanQ - (alive.titan || 0)));
                    else if (cls === 'kolos' || cls === 'modular')
                        cap = Math.min(ctx.reserve[tag][cls] || 0, Math.max(0, ctx.quotas[tag].kolosQ - (alive.kolos || 0) - (alive.modular || 0)));
                    else
                        cap = Math.min(ctx.reserve[tag][cls] || 0); /* R27: фронтовая доля — источник резерва */
                    caps[cls] = Math.max(0, Math.floor(cap));
                }
                if (freePool <= 0) {
                    console.info('[front-battle] Подкрепление стороны ' + (si + 1) + ': спрос ' + rest + ', но мест в пуле нет (R29) — ввод не состоялся');
                    continue;
                }
                if (INJECT_ORDER.reduce((n, c) => n + caps[c], 0) <= 0) {
                    console.info('[front-battle] Подкрепление стороны ' + (si + 1) + ': спрос ' + rest + ', но резерв и фронтовая доля пусты — ввод не состоялся');
                    continue;
                }
                let plan;
                if (freePool >= rest && INJECT_ORDER.reduce((n, c) => n + caps[c], 0) >= rest) {
                    plan = {};
                    let left = rest, pool = freePool;
                    for (const cls of INJECT_ORDER) { /* места хватает — строго по порядку R31 */
                        const give = Math.min(demand[cls], caps[cls], left, pool);
                        plan[cls] = give;
                        left -= give;
                        pool -= give;
                    }
                } else
                    plan = waterfill(demand, caps, freePool);
                if (input === previous)
                    input = unfreezeState(previous); /* мутации — только на копии */
                let anyGive = 0;
                for (const cls of INJECT_ORDER) {
                    const give = plan[cls] || 0;
                    if (give <= 0)
                        continue;
                    const made = injectUnits(input, ctx, si, cls, give, lookup);
                    ctx.injected[tag][cls] = (ctx.injected[tag][cls] || 0) + made;
                    anyGive += made;
                    injectedThisCall = true;
                }
                if (anyGive > 0)
                    R.acc = emptyLoss(); /* R29: спрос обнуляется после фактического ввода */
                else
                    console.info('[front-battle] Подкрепление стороны ' + (si + 1) + ': спрос ' + rest + ', но нет шаблонов классов — ввод не состоялся');
                if (anyGive > 0 && anyGive < rest)
                    console.info('[front-battle] Подкрепление стороны ' + (si + 1) + ': введено ' + anyGive + ' из спроса ' + rest + ' (лимиты R29/R30)');
            }
        }
        /* FB-2/правило 2: нетто-сдвиг нижних границ канваса = бонус от перевеса побед − штраф за уничтоженные слоты */
        const stF = (!ctx.frontDone && ctx.frontState) ? ctx.frontState : null;
        const bon = stF && stF.canvasBonus ? stF.canvasBonus : {A: 0, B: 0};
        const pen = stF && stF.livePenalty ? stF.livePenalty : {A: 0, B: 0};
        const shift = {
            A: (bon.A || 0) - (pen.A || 0),
            B: (bon.B || 0) - (pen.B || 0)
        };
        let saved = null;
        if (shift.A || shift.B) {
            input = unfreezeState(input); /* мутации — только на размороженной копии (фикс TypeError i7) */
            saved = [];
            input.units.forEach((u, i) => {
                const tag = u.sideId === ctx.sideIds[0] ? 'A' : u.sideId === ctx.sideIds[1] ? 'B' : null;
                const s = tag ? shift[tag] : 0;
                if (!s)
                    return;
                saved.push({i, attackMin: u.attackMin, defenseMin: u.defenseMin});
                u.attackMin = Math.max(0, u.attackMin + s);
                if (u.attackMax != null && u.attackMin > u.attackMax)
                    u.attackMin = u.attackMax;
                u.defenseMin = Math.max(0, u.defenseMin + s);
                if (u.defenseMax != null && u.defenseMin > u.defenseMax)
                    u.defenseMin = u.defenseMax;
            });
            console.info('[front-battle] Сдвиг нижних границ канваса на этот раунд: A ' + (shift.A >= 0 ? '+' : '') + shift.A + ' · B ' + (shift.B >= 0 ? '+' : '') + shift.B + ' (бонус ' + (bon.A || 0) + '/' + (bon.B || 0) + ', штраф ' + (pen.A || 0) + '/' + (pen.B || 0) + ')');
        }
        let next = origNext(input, opts);
        if (saved) { /* откат — точный, по сохранённым оригиналам, тоже на копии */
            next = unfreezeState(next);
            for (const s of saved) {
                const u = next.units[s.i];
                if (u) {
                    u.attackMin = s.attackMin;
                    u.defenseMin = s.defenseMin;
                }
            }
        }
        if (stF)
            stF.canvasBonus = null; /* FB-2: бонус сгорает после своего раунда */
		        ctx.fbWaitCanvas = false;

        const lookupNext = buildTypeLookup(next, ctx.typeMaps, ctx.sideIds);
        for (let si = 0; si < 2; si++) {
            const tag = si ? 'B' : 'A';
            const now = classAlive(next, ctx.sideIds[si], lookupNext);
            const prevAlive = ctx.lastAlive[tag];
            let lossAny = false;
            if (prevAlive)
                for (const cls of ALL_CLASSES) {
                    const d = Math.max(0, (prevAlive[cls] || 0) - (now[cls] || 0));
                    if (d > 0) {
                        ctx.pendingLoss[tag][cls] += d;
                        ctx.rein[tag].acc[cls] = (ctx.rein[tag].acc[cls] || 0) + d; /* R29: потери копятся до ввода */
                        lossAny = true;
                    }
                }
            if (lossAny && !ctx.reinUnlock[tag]) { /* R28: разблокировка по первым потерям */
                ctx.reinUnlock[tag] = true;
                ctx.rein[tag].pause = Math.max(0, 3 - (ctx.frontWins[tag] || 0));
                console.info('[front-battle] Первые потери стороны ' + (si + 1) + ' — подкрепление разблокировано, пауза R28: ' + ctx.rein[tag].pause + ' раунд(ов)');
            }
            if (lossAny || injectedThisCall)
                ctx.counter[tag] = 0; /* R37.1: ввод сбрасывает счётчик */
            else
                ctx.counter[tag]++;
            ctx.lastAlive[tag] = now;
        }
        if (!next.finished) {
            if (ctx.counter.A >= 50 || ctx.counter.B >= 50) { /* R37 */
                next = unfreezeState(next);
                finalizeState(next, ctx, 'R37');
            } else if (next.completedRounds >= SIM_CEILING) { /* R40 */
                next = unfreezeState(next);
                finalizeState(next, ctx, 'R40');
            }
        }
        if (next.finished && !ctx.frontDone && ctx.frontState) { /* канвас кончился раньше фронта — фронт дочитывается без модов */
            const st = ctx.frontState;
            finalizeFront(st);
            completeFront(ctx, st);
        }
        ctx.canvasFinished = !!next.finished;
        ctx.canvasRounds = next.completedRounds;
        contexts.set(next, ctx);
        if (!panel.hidden)
            renderPanel();
        return next;
    };

    /* ---------- R23/R4: восстановление численности при сохранении итога ---------- */
    function restoreFleets(ctx) {
        if (!ctx || !ctx.plan || ctx.restored)
            return;
        ctx.restored = true;
        let data;
        try {
            data = app.getData();
        } catch (error) {
            return;
        }
        if (!data || !Array.isArray(data.fleets))
            return;
        const resolve = f => (window.CommanderRegistry ? CommanderRegistry.resolveFleet(f, data) : f);
        for (let si = 0; si < 2; si++) {
            const tag = si ? 'B' : 'A';
            const entry = ctx.plan.sides[si];
            const clsCanvas = entry.split.sim;
            const ret = {};
            for (const cls of ALL_CLASSES)
                ret[cls] = Math.max(0, (ctx.frontNow[tag][cls] || 0) - ((ctx.injected && ctx.injected[tag][cls]) || 0));
            for (const cls of ALL_CLASSES) {
                if (!ret[cls])
                    continue;
                const items = [];
                for (const fid of entry.side.fleetIds) { /* порядок как в trimRoster */
                    const orig = data.fleets.find(x => String(x.id) === String(fid));
                    if (!orig)
                        continue;
                    if (!orig.shipTypes) { /* легаси-флот */
                        if (cls !== 'destroyer')
                            continue;
                        items.push({fleet: orig, t: null, orig: orig.count || 0, alloc: Math.min(orig.count || 0, clsCanvas.destroyer || 0)});
                        continue;
                    }
                    let types = [];
                    try {
                        types = ENGINE.types(resolve(orig)) || [];
                    } catch (error) {}
                    for (const t of types)
                        if (classOf(t) === cls && t.count)
                            items.push({fleet: orig, t, orig: t.count, alloc: 0});
                }
                if (!items.length)
                    continue;
                const allocs = distribute(clsCanvas[cls] || 0, new Map(items.map((it, i) => [i, it.orig])));
                for (const [i, n] of allocs)
                    items[i].alloc = n;
                const frontParts = items.map(it => Math.max(0, it.orig - it.alloc));
                const sumF = frontParts.reduce((a, b) => a + b, 0);
                const shares = sumF > 0
                    ? distribute(ret[cls], new Map(items.map((it, i) => [i, frontParts[i]])))
                    : distribute(ret[cls], new Map(items.map((it, i) => [i, it.orig])));
                for (const [i, add] of shares) {
                    const it = items[i];
                    if (!add)
                        continue;
                    if (it.t)
                        it.t.count = (it.alloc > 0 ? (it.t.count || 0) : 0) + add;
                    else
                        it.fleet.count = (it.alloc > 0 ? (it.fleet.count || 0) : 0) + add;
                }
            }
            for (const fid of entry.side.fleetIds) { /* f.count = сумма по типам */
                const f = data.fleets.find(x => String(x.id) === String(fid));
                if (!f || !f.shipTypes)
                    continue;
                let total = 0;
                for (const t of f.shipTypes)
                    total += t.count || 0;
                f.count = total;
            }
        }
    }
    document.addEventListener('click', event => {
        const t = event.target;
        if (!t || !t.closest || !t.closest('#battle-save') || !lastCtx || lastCtx.restored)
            return;
        setTimeout(() => restoreFleets(lastCtx), 80);
    }, true);

    /* ---------- кнопка «Проиграть следующий раунд»: чередование фронта и канваса ---------- */
    document.addEventListener('click', event => {
        const t = event.target;
        if (!t || !t.closest || !t.closest('#round-extend'))
            return;
        const ctx = lastCtx;
        if (!ctx || !ctx.frontState || ctx.frontState.finished)
            return; /* фронт завершён — обычный ход канваса */
                if (ctx.fbWaitCanvas) { /* чередование: этот клик уходит канвасу */
            ctx.fbWaitCanvas = false;
            return;
        }
        const st = ctx.frontState;
        event.preventDefault();
        event.stopImmediatePropagation(); /* этот клик играет раунд фронта */
        try {
            const rec = stepFrontBattle(st);
            ctx.fbWaitCanvas = true;

            if (rec) {
                consoleFrontLog(rec);
                registerFrontRound(ctx, rec); /* R28 */
                ctx.frontJournal = st.journal;
                if (st.finished)
                    completeFront(ctx, st);
            }
        } catch (error) {
            console.error('[front-battle] Ошибка раунда фронта:', error);
        }
        renderFrontLog();
        if (!panel.hidden)
            renderPanel();
    }, true);

    /* ---------- диалог ручного состава канваса ---------- */
    let dialogEl = null;
    function domSides() {
        return [...document.querySelectorAll('#battle-sides .battle-side')].map((el, i) => {
            const head = el.querySelector('.battle-side-head input');
            return {
                el,
                id: el.dataset.sideId,
                name: head && head.value ? head.value : 'Сторона ' + (i + 1),
                fleetIds: [...el.querySelectorAll('[data-fleet-id]')].map(c => c.dataset.fleetId)
            };
        });
    }
    function closeDialog() {
        if (dialogEl) {
            const d = dialogEl;
            dialogEl = null;
            if (typeof d.close === 'function' && d.open)
                d.close();
            d.remove();
        }
    }
    function openCanvasDialog() {
        if (dialogEl)
            return true;
        const doms = domSides();
        if (doms.length !== 2)
            return false; /* механика фронтов — на 2 стороны */
        const data = app.getData();
        const resolve = f => (window.CommanderRegistry ? CommanderRegistry.resolveFleet(f, data) : f);
        const fleetsR = data.fleets.map(f => resolve(f)).filter(Boolean);
        const invs = doms.map(d => sideInventory({fleetIds: d.fleetIds}, fleetsR));
        const overlay = document.createElement('dialog'); /* нативный dialog: рендерится в top-layer выше окна симулятора */
        overlay.className = 'fb-modal fb-dialog';
        overlay.addEventListener('cancel', e => { e.preventDefault(); closeDialog(); });
        const box = overlay;
        const title = node('div', 'СОСТАВ КАНАВАСА', 'fb-title');
        box.append(title);
        box.append(node('p', 'Сколько и каких классов кораблей выставить на канвас. Остальные воюют на фронтах; тяжёлые классы вне квот — в резерве. Максимум 3000 юнитов на сторону.', 'fb-note'));
        const cols = node('div', null, 'fb-cols');
        const colsArr = [];
        invs.forEach((inv, i) => {
            const col = node('div', null, 'fb-col');
            col.append(node('div', doms[i].name.toUpperCase(), 'fb-colname'));
            const auto = node('input');
            auto.type = 'checkbox';
            auto.checked = true;
            const autoLabel = node('label', null, 'fb-auto');
            autoLabel.append(auto, document.createTextNode(' Автосплит'));
            col.append(autoLabel);
            const rows = {};
            const sliders = {};
            const state = {};
            const pre = inv ? autoSplit(inv).sim : {};
            for (const cls of ALL_CLASSES)
                state[cls] = Math.min(pre[cls] || 0, inv ? inv[cls].total : 0);
            const others = c => ALL_CLASSES.filter(x => x !== c);
            const totalOf = () => ALL_CLASSES.reduce((n, c) => n + state[c], 0);
            const sumLine = node('small', null, 'fb-sum');
            /* связанные ползунки: подъём одного сжимает остальные в пределах 3000 и квот владения */
            const apply = (cls, value) => {
                const own = inv ? inv[cls].total : 0;
                state[cls] = Math.max(0, Math.min(Math.round(value) || 0, own));
                const excess = totalOf() - CANVAS_LIMIT;
                if (excess > 0) {
                    const pool = others(cls).reduce((n, c) => n + state[c], 0);
                    if (pool > 0) {
                        const cut = {};
                        let taken = 0;
                        for (const c of others(cls))
                            if (state[c] > 0) {
                                cut[c] = Math.floor(state[c] * excess / pool);
                                taken += cut[c];
                            }
                        if (taken < excess)
                            for (const c of others(cls).sort((a, b) => state[b] - state[a])) {
                                if (taken >= excess)
                                    break;
                                const add = Math.min(excess - taken, state[c] - (cut[c] || 0));
                                cut[c] = (cut[c] || 0) + add;
                                taken += add;
                            }
                        for (const c in cut)
                            state[c] -= cut[c];
                    }
                }
                if (totalOf() > CANVAS_LIMIT)
                    state[cls] = Math.max(0, state[cls] - (totalOf() - CANVAS_LIMIT));
                refresh();
            };
            const refresh = () => {
                const total = totalOf();
                for (const cls of ALL_CLASSES) {
                    const own = inv ? inv[cls].total : 0;
                    const free = Math.max(0, CANVAS_LIMIT - (total - state[cls]));
                    sliders[cls].max = String(Math.min(own, free));
                    sliders[cls].value = String(state[cls]);
                    rows[cls].value = String(state[cls]);
                }
                sumLine.textContent = 'Сумма: ' + total + ' / 3000' + (total > CANVAS_LIMIT ? ' — превышение будет сжато пропорционально' : '');
                sumLine.classList.toggle('fb-warn', total > CANVAS_LIMIT);
            };
            for (const cls of ALL_CLASSES) {
                const row = node('div', null, 'fb-row');
                const lab = node('label', NAMES[cls], 'fb-lab');
                const slider = node('input');
                slider.type = 'range';
                slider.min = '0';
                const inp = node('input');
                inp.type = 'number';
                inp.min = '0';
                inp.step = '1';
                const hint = node('small', 'владение: ' + (inv ? inv[cls].total : 0), 'fb-hint');
                row.append(lab, slider, inp, hint);
                col.append(row);
                sliders[cls] = slider;
                rows[cls] = inp;
                slider.addEventListener('input', () => {
                    if (!auto.checked)
                        apply(cls, Number(slider.value));
                });
                inp.addEventListener('input', () => {
                    if (auto.checked)
                        return;
                    const total = totalOf() - state[cls] + (Number(inp.value) || 0);
                    sumLine.textContent = 'Сумма: ' + total + ' / 3000' + (total > CANVAS_LIMIT ? ' — превышение будет сжато пропорционально' : '');
                    sumLine.classList.toggle('fb-warn', total > CANVAS_LIMIT);
                });
                inp.addEventListener('change', () => {
                    if (!auto.checked)
                        apply(cls, Number(inp.value));
                });
            }
            col.append(sumLine);
            auto.onchange = () => {
                const on = auto.checked;
                for (const cls of ALL_CLASSES) {
                    sliders[cls].disabled = on;
                    rows[cls].disabled = on;
                    if (on)
                        state[cls] = pre[cls] || 0;
                }
                refresh();
            };
            refresh();
            col._rows = rows;
            col._auto = auto;
            cols.append(col);
            colsArr.push(col);
        });
        const err = node('div', null, 'fb-error');
        const actions = node('div', null, 'fb-actions');
        const cancel = node('button', 'Отмена', 'fb-btn');
        const ok = node('button', 'Подтвердить', 'fb-btn fb-ok');
        actions.append(cancel, ok);
        box.append(cols, err, actions);
        document.body.append(overlay);
        dialogEl = overlay;
        overlay.showModal();
        cancel.onclick = closeDialog;
        overlay.onclick = e => {
            if (e.target !== overlay)
                return;
            const r = overlay.getBoundingClientRect();
            if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
                closeDialog(); /* клик по фону — окна (топ-слой) */
        };
        ok.onclick = () => {
            try {
                pending = {manualSides: colsArr.map((col, i) => col._auto.checked ? null : (() => {
                    const man = {};
                    for (const cls of ALL_CLASSES)
                        man[cls] = Math.max(0, Math.floor(Number(col._rows[cls].value) || 0));
                    return man;
                })())};
                arming = true;
                const btn = $('battle-start'); /* i10: старт ДО закрытия окна — не начался, окно остаётся с ошибкой */
                let started = false;
                if (btn) {
                    btn.click();
                    const setup = $('battle-setup'),
                    errEl = $('battle-error');
                    started = !!(setup && setup.hidden && !(errEl && errEl.textContent));
                }
                arming = false;
                if (started) {
                    closeDialog();
                } else {
                    const msg = ($('battle-error') && $('battle-error').textContent) || 'Бой не начался — проверьте состав.';
                    err.textContent = msg;
                    console.error('[front-battle] Старт боя не состоялся: ' + msg);
                }
            } catch (error) {
                arming = false;
                err.textContent = String(error.message || error);
            }
        };
        return true;
    }
    document.addEventListener('click', event => {
        const t = event.target;
        if (!t || !t.closest || !t.closest('#battle-start') || arming || dialogEl)
            return;
        if (openCanvasDialog()) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    }, true);

    /* ---------- панель отчёта о фронтах ---------- */
    const floatBtn = node('button', '⚔ Фронты', 'fb-float');
    floatBtn.type = 'button';
    floatBtn.hidden = true;
    /* i14: кнопка живёт в боевой части симулятора — командная панель раунда #round-controls внутри #battle-playback; */
    /* панель раунда скрыта в окне настройки состава, поэтому кнопка видна только в бою. Фолбэк — #battle-dialog (top-layer), затем body */
    const roundBar = $('round-controls'),
    host = $('battle-dialog') || document.body; /* вне dialog он был бы под топ-слоем и некликабелен */
    (roundBar || host).append(floatBtn);
    const panel = node('div', null, 'fb-panel');
    panel.hidden = true;
    host.append(panel);
    floatBtn.onclick = () => {
        panel.hidden = !panel.hidden;
        if (!panel.hidden)
            renderPanel();
    };
    function renderPanel() {
        const ctx = lastCtx;
        if (!ctx) {
            panel.replaceChildren(node('p', 'Активного фронта нет.'));
            return;
        }
        const st = ctx.frontState;
        if (st && !ctx.frontDone) { /* фронт в бою — живая сводка */
            const box = node('div');
            const close = node('button', '×', 'fb-close');
            close.onclick = () => { panel.hidden = true; };
            box.append(close);
            box.append(node('div', 'БИТВА ФРОНТОВ — ИДЁТ', 'fb-title'));
            box.append(node('p', 'Раунд фронта: ' + st.rounds + ' из 200 · раунд канваса: ' + (ctx.canvasRounds || 0)));
            box.append(node('p', 'Счёт прошлого раунда: Сторона 1 - ' + (st.W ? st.W.A : 0) + ' — Сторона 2 - ' + (st.W ? st.W.B : 0)));
            const slotLine = (s, cls, idx) => 'Слот ' + idx + ' — ' + (s.holder == null ? 'не занят' : s.holder !== cls ? NAMES[s.holder] + ' (замещает ' + NAMES[cls] + ')' : NAMES[cls]) + ' — ' + Math.max(0, s.count) + (s.stats ? ' · мощь ' + Math.round(s.stats.power) : '');
            for (const [sideIdx, label] of [[0, 'Сторона 1'], [1, 'Сторона 2']]) {
                const sec = node('div', null, 'fb-sec');
                sec.append(node('div', label, 'fb-head2'));
                let idx = 0;
                for (const cls of FRONT_CLASSES) {
                    idx++;
                    sec.append(node('small', slotLine(st.sides[sideIdx].slots[cls], cls, idx)));
                }
                sec.append(node('small', 'Подкрепление: ' + reinLabel(ctx, sideIdx ? 'B' : 'A')));
                box.append(sec);
            }
            box.append(node('small', 'Нажатия чередуются: сначала раунд фронта, затем раунд канваса.'));
            panel.replaceChildren(box);
            return;
        }
        const f = ctx.front;
        const box = node('div');
        const close = node('button', '×', 'fb-close');
        close.onclick = () => {
            panel.hidden = true;
        };
        box.append(close);
        box.append(node('div', 'БИТВА ФРОНТОВ — ЗАВЕРШЕНА' + (f.winner ? ' · ПОБЕДА СТОРОНЫ ' + (f.winner === 'A' ? '1' : '2') : f.draw ? ' · НИЧЬЯ' : ''), 'fb-title'));
        box.append(node('p', 'Раунд фронта: ' + f.rounds + ' из 200 · раунд канваса: ' + (ctx.canvasRounds || 0)));
        const lastF = f.trace[f.trace.length - 1] || {W: f.W};
        const W = (f.winner || f.draw) ? f.W : (lastF.W || f.W);
        box.append(node('p', 'Счёт прошлого раунда: Сторона 1 - ' + W.A + ' — Сторона 2 - ' + W.B));
        for (const [tag, label] of [['A', 'Сторона 1'], ['B', 'Сторона 2']]) {
            const sec = node('div', null, 'fb-sec');
            sec.append(node('div', label, 'fb-head2'));
            let idx = 0;
            for (const cls of FRONT_CLASSES) {
                idx++;
                const s = f.slots[tag][cls];
                sec.append(node('small', 'Слот ' + idx + ' — ' + (s.holder == null ? 'не занят' : s.holder !== cls ? NAMES[s.holder] + ' (замещает ' + NAMES[cls] + ')' : NAMES[cls]) + ' — ' + Math.max(0, s.count) + (s.stats ? ' · мощь ' + Math.round(s.stats.power) : '')));
            }
            const mod = f.mods[tag];
            sec.append(node('small', 'Множитель ×' + mod.mult.toFixed(2) + ' · штраф −' + mod.penalty + ' к броскам'));
            sec.append(node('small', 'Фронт: ' + FRONT_CLASSES.map(c => NAMES[c] + ' ' + Math.max(0, ctx.frontNow[tag][c] || 0)).join(', ')));
            sec.append(node('small', 'Резерв: ' + ['titan', 'kolos', 'modular', 'cruiser', 'battleship'].map(c => NAMES[c] + ' ' + Math.max(0, ctx.reserve[tag][c] || 0)).join(', ')));
            sec.append(node('small', 'Подкрепление: ' + reinLabel(ctx, tag)));
            box.append(sec);
        }
        if (ctx.injectedLog && ctx.injectedLog.length) {
            const log = node('div', null, 'fb-sec');
            log.append(node('div', 'ВВОД РЕЗЕРВА', 'fb-head2'));
            for (const e of ctx.injectedLog.slice(-10))
                log.append(node('small', 'Раунд ' + e.round + ' · сторона ' + e.side + ' · ' + NAMES[e.cls] + ' ×' + e.amount));
            box.append(log);
        }
        if (ctx.counter && (ctx.counter.A || ctx.counter.B))
            box.append(node('small', 'Без изменений: A ' + ctx.counter.A + '/50, B ' + ctx.counter.B + '/50 (R37)'));
        if (ctx.finalInfo) {
            const fi = ctx.finalInfo;
            box.append(node('small', 'Канвас завершён по ' + (fi.reason === 'R37' ? 'R37 (50 раундов без изменений)' : 'R40 (потолок 100 раундов)') + '. Остаточная мощь: A ' + Math.round(fi.power.A) + ' — B ' + Math.round(fi.power.B) + '.'));
        }
        panel.replaceChildren(box);
    }

    /* ---------- стили ---------- */
    const style = document.createElement('style');
    style.textContent =
        'dialog.fb-modal{margin:auto;border:0;background:transparent;padding:0}' +
        'dialog.fb-modal::backdrop{background:rgba(7,12,18,.82)}' +
        '.fb-dialog{max-width:880px;width:100%;max-height:88vh;overflow:auto;padding:24px;border:1px solid var(--line,#273b4c);border-radius:6px;background:rgba(10,19,28,.98);box-shadow:0 12px 50px rgba(0,0,0,.5);position:relative}' +
        '.fb-dialog:before{content:"";position:absolute;top:-1px;left:20px;width:42px;height:2px;background:var(--gold,#dfc189)}' +
        '.fb-title{font:600 16px Bahnschrift,Arial,sans-serif;letter-spacing:2px;color:var(--gold,#dfc189);margin-bottom:10px}' +
        '.fb-note{font-size:12px;color:#91a4b6;margin:0 0 14px;line-height:1.5}' +
        '.fb-cols{display:flex;gap:20px;flex-wrap:wrap}' +
        '.fb-col{flex:1 1 300px;min-width:280px;border:1px solid #273b4c;border-radius:6px;padding:14px;background:rgba(11,20,30,.6)}' +
        '.fb-colname{font:12px SFMono-Regular,Consolas,monospace;letter-spacing:1.5px;color:#78dfea;margin-bottom:10px}' +
        '.fb-auto{display:flex;align-items:center;gap:6px;font-size:13px;margin-bottom:10px;cursor:pointer}' +
        '.fb-row{display:flex;align-items:center;gap:6px;margin:6px 0}' +
        '.fb-row .fb-lab{flex:0 0 88px;font-size:12px}'+'.fb-row input[type=range]{flex:1 1 60px;min-width:60px;height:4px;background:#1d2f3f;border-radius:2px;outline:none;-webkit-appearance:none;appearance:none;cursor:pointer}'+'.fb-row input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;border-radius:50%;background:#78dfea;border:1px solid #0b141e}'+'.fb-row input[type=range]::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:#78dfea;border:1px solid #0b141e}'+'.fb-row input[type=range]::-moz-range-track{height:4px;background:#1d2f3f;border-radius:2px}' +
        '.fb-row input[type=number]{width:54px;background:#080f17;border:1px solid #273b4c;color:#e4eef6;padding:3px 5px;border-radius:4px;font-size:12px;text-align:center}' +
        '.fb-hint{font:10px SFMono-Regular,Consolas,monospace;color:#91a4b6;min-width:96px;text-align:right}' +
        '.fb-sum{display:block;margin-top:8px;color:#91a4b6}' +
        '.fb-sum.fb-warn{color:#ffb66a}' +
        '.fb-actions{display:flex;gap:10px;justify-content:flex-end;margin-top:18px}' +
        '.fb-btn{padding:9px 18px;border-radius:4px;border:1px solid #273b4c;background:#0d1822;color:#e4eef6;font-size:13px}' +
        '.fb-btn:hover{color:#78dfea;border-color:#527887}' +
        '.fb-ok{border-color:#5d5038;color:#dfc189}' +
        '.fb-ok:hover{color:#dfc189;background:#172c39}' +
        '.fb-error{color:#ff8a7a;font-size:12px;margin-top:10px;min-height:16px}' +
        '.fb-float{position:static;margin-left:auto;background:#0b141e;border:1px solid #5d5038;color:#dfc189;border-radius:4px;padding:10px 14px;font-size:13px;box-shadow:0 6px 24px rgba(0,0,0,.4)}' +
        '.fb-float:hover{background:#172c39}' +
        '.fb-panel{position:fixed;right:20px;bottom:110px;z-index:60;width:min(440px,94vw);max-height:64vh;overflow:auto;padding:18px;border:1px solid #273b4c;border-radius:6px;background:rgba(10,19,28,.98);box-shadow:0 12px 50px rgba(0,0,0,.5)}' +
        '.fb-panel p{margin:4px 0;font-size:13px}' +
        '.fb-panel small{display:block;color:#91a4b6;font-size:11px;margin:3px 0;line-height:1.45}' +
        '.fb-sec{border-top:1px solid #273b4c;margin-top:10px;padding-top:8px}' +
        '.fb-head2{font:12px SFMono-Regular,Consolas,monospace;letter-spacing:1.2px;color:#78dfea;margin-bottom:6px}' +
        '.fb-grid{display:flex;flex-wrap:wrap;gap:6px}' +
        '.fb-cell{background:rgba(11,20,30,.7);border:1px solid #273b4c;border-radius:3px;padding:3px 7px;font-size:11px}' +
        '.fb-close{position:absolute;top:10px;right:12px;background:none;border:none;font-size:18px;color:#91a4b6}' +
        '.fb-close:hover{color:#e4eef6}' +
        '.fb-journal{margin-top:10px;border:1px solid #273b4c;border-radius:4px;background:rgba(11,20,30,.55);padding:8px 10px}' +
        '.fb-journal summary{cursor:pointer;font:12px SFMono-Regular,Consolas,monospace;letter-spacing:1px;color:#78dfea}' +
        '.fb-jline{font:11px SFMono-Regular,Consolas,monospace;color:#cfe0ef;line-height:1.55;white-space:pre-wrap}';
    document.head.append(style);

    /* ---------- отладочный доступ (для прогонов) ---------- */
    window.__frontBattle = {
        autoSplit,
        manualSplit,
        runFrontBattle,
        initFrontBattle,
        stepFrontBattle,
        renderFrontLog,
        sideInventory,
        lastCtx: () => lastCtx
    };
})();
