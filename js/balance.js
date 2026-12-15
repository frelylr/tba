/**
 * TBA 分队算法（全场 2 队 / 半场 3 队）
 *
 * 优先级（依次比较，前一项相同才看后一项）：
 *   全场 2 队：位置 —— 能力值 —— 体能（先“断档”，再“对位”）—— 其余五项形状
 *   半场 3 队：位置 —— 能力值 —— 平均身高 —— 其余五项形状
 *
 * 位置：每个位置在各队之间的人数差（最大减最小）尽量小，不可能再低时取理论最小值。
 * 能力：一律按「人均」比（场上同时在场人数相同，比总量等于看谁队里人多），
 *   即各队（总能力 ÷ 人数）的最大差，5 分以内视为同一档，档内交给下一项决定。
 *
 * 体能（只用于全场）：
 *   覆盖 = min(100, 该位置体能合计)。一个人能打满全场记 100；某队该位置只有 1 人时，
 *   那个人只能从头打到尾，体能 60 就意味着最后 40% 的比赛没人在位（断档）；另一队有 2 个人
 *   轮流上岗，合计够 100 就能全场不断档。所以「1 个体能 90」对「2 个 60 + 70」是均衡的，
 *   体能差的球员应该集中在人多的那一队轮换。人数不平的位置（断档）优先于人数相同的位置（对位）。
 *
 * 身高（只用于半场）：半场没有换下来喘气的余地，身高直接影响篮板和护框，
 *   所以第三优先级改成各队平均身高的最大差，体能不再参与。
 *
 * 纯逻辑模块，浏览器里挂到 window.TbaBalance，Node 里可 require，方便单独测试。
 */
(function (global, factory) {
    if (typeof module === 'object' && typeof module.exports === 'object') {
        module.exports = factory();
    } else {
        global.TbaBalance = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    var CATEGORIES = ['offense', 'defense', 'stamina', 'awareness', 'toughness', 'consistency'];
    var POSITIONS = ['PG', 'SG', 'SF', 'PF', 'C'];
    var UNKNOWN = 'UNK';
    var POS_TOTAL = POSITIONS.length + 1;

    var LOW_STAMINA = 60;       // 体能 ≤ 此值视为“需要轮换”
    var ABILITY_BUCKET = 10;    // 总能力差在此范围内算同一档（内部排序用）
    var AVG_BUCKET = 5;         // 人均能力差在此范围内算同一档，交给下一项决定
    var POSITION_SLACK = 2;     // 老参数（位置已改为硬约束，保留导出给外部兼容）
    var POSITION_SLACK_3 = 1;   // 同上
    var ABILITY_TOLERANCE = 10; // 同上
    var STAMINA_FULL = 100;     // 一个位置打满全场需要的体能
    var STAMINA_TOLERANCE = 10; // 同上
    var HEIGHT_TOLERANCE = 3;   // 平均身高差多少厘米算明显（用于结果说明）

    function num(value) {
        return typeof value === 'number' && isFinite(value) ? value : 0;
    }

    function totalOf(player) {
        return CATEGORIES.reduce(function (sum, key) {
            return sum + num(player[key]);
        }, 0);
    }

    function staminaOf(player) {
        return num(player.stamina);
    }

    function heightOf(player) {
        return num(player.height);
    }

    function posIndexOf(player) {
        var i = POSITIONS.indexOf(player.position);
        return i < 0 ? POSITIONS.length : i;
    }

    function posName(index) {
        return POSITIONS[index] || UNKNOWN;
    }

    function toEntry(player, jitter) {
        var total = totalOf(player);
        return {
            player: player,
            total: total,
            stamina: staminaOf(player),
            height: heightOf(player),
            pi: posIndexOf(player),
            // 扰动只影响先后顺序，用于“换个分法”时换一套同样均衡的组合
            sortKey: total + (jitter ? Math.random() * jitter : 0)
        };
    }

    function zeroCounts() {
        var arr = [];
        for (var i = 0; i < POS_TOTAL; i++) arr.push(0);
        return arr;
    }

    function emptyTeams(teamCount) {
        var teams = [];
        for (var i = 0; i < teamCount; i++) teams.push([]);
        return teams;
    }

    // 每队分几个人：尽量平均，除不尽的先给前面几队
    function teamSizes(n, teamCount) {
        var base = Math.floor(n / teamCount);
        var rem = n % teamCount;
        var out = [];
        for (var i = 0; i < teamCount; i++) out.push(base + (i < rem ? 1 : 0));
        return out;
    }

    /**
     * 第一步：贪心铺底
     * 人数先锁死（各队相差不超过 1 人），再按能力从高到低分配：
     * 优先去「该位置人最少」的队，其次人最少的队，最后总能力最低的队。
     */
    function seed(entries, teamCount) {
        var teams = emptyTeams(teamCount);
        var counts = [];
        var totals = [];
        var caps = teamSizes(entries.length, teamCount);
        var i;

        for (i = 0; i < teamCount; i++) {
            counts.push(zeroCounts());
            totals.push(0);
        }

        entries.slice().sort(function (a, b) {
            return b.sortKey - a.sortKey;
        }).forEach(function (entry) {
            var pick = -1;
            var bestPos = 0;
            var bestSize = 0;
            var bestTotal = 0;
            var t;

            for (t = 0; t < teamCount; t++) {
                if (teams[t].length >= caps[t]) continue;
                var c = counts[t][entry.pi];
                var size = teams[t].length;
                var total = totals[t];
                if (pick < 0
                    || c < bestPos
                    || (c === bestPos && (size < bestSize
                        || (size === bestSize && total < bestTotal)))) {
                    pick = t;
                    bestPos = c;
                    bestSize = size;
                    bestTotal = total;
                }
            }

            if (pick < 0) return;
            teams[pick].push(entry);
            counts[pick][entry.pi]++;
            totals[pick] += entry.total;
        });

        return teams;
    }

    /**
     * 随机铺底：直接随机分成 N 堆（人数先锁死），再交给交换优化，
     * 用来给“换个分法”提供不同的起点。
     */
    function randomSeed(entries, teamCount) {
        var shuffled = entries.slice().sort(function () {
            return Math.random() - 0.5;
        });
        var caps = teamSizes(shuffled.length, teamCount);
        var teams = [];
        var at = 0;
        var i;

        for (i = 0; i < teamCount; i++) {
            teams.push(shuffled.slice(at, at + caps[i]));
            at += caps[i];
        }
        return teams;
    }

    function collect(team) {
        var s = {
            count: zeroCounts(),
            stamina: [],
            cats: [],
            total: 0,
            staminaSum: 0,
            low: 0,
            heightSum: 0,
            heightCount: 0
        };
        var i;

        for (i = 0; i < POS_TOTAL; i++) s.stamina.push(0);
        for (i = 0; i < CATEGORIES.length; i++) s.cats.push(0);

        for (i = 0; i < team.length; i++) {
            var entry = team[i];
            s.count[entry.pi]++;
            s.stamina[entry.pi] += entry.stamina;
            s.total += entry.total;
            s.staminaSum += entry.stamina;
            if (entry.stamina <= LOW_STAMINA) s.low++;
            if (entry.height > 0) {
                s.heightSum += entry.height;
                s.heightCount++;
            }

            for (var c = 0; c < CATEGORIES.length; c++) {
                s.cats[c] += num(entry.player[CATEGORIES[c]]);
            }
        }

        return s;
    }

    /**
     * 衡量一套分组
     * posSpread      各位置人数极差之和（第一优先级，2 队时等于原来的位置差）
     * sizes          各队人数
     * abilitySpread  各队总能力值的最大差（仅供参考，不参与排序）
     * avgTotals      各队人均能力值
     * avgSpread      人均能力值的最大差（排序用的能力口径）
     * avgBucket      人均能力差所在档（5 分一档）
     * bucket         总能力差所在档（10 分一档，内部备用）
     * staminaCover   人数不平的位置上，体能覆盖的差（断档风险，只算 2 队）
     * staminaPair    人数相同的位置上，体能覆盖的差（对位体能，只算 2 队）
     * heightSpread   各队平均身高的最大差（半场用）
     * catSpread      其余五项能力的极差之和
     */
    function measure(teams) {
        var n = teams.length;
        var stats = [];
        var i;
        var p;
        var k;

        for (i = 0; i < n; i++) stats.push(collect(teams[i]));

        var posSpread = 0;
        for (p = 0; p < POS_TOTAL; p++) {
            var hi = -1;
            var lo = Infinity;
            for (i = 0; i < n; i++) {
                var c = stats[i].count[p];
                if (c > hi) hi = c;
                if (c < lo) lo = c;
            }
            posSpread += hi - lo;
        }

        var staminaCover = 0;
        var staminaPair = 0;
        var rotateCost = 0;
        if (n === 2) {
            for (p = 0; p < POS_TOTAL; p++) {
                var ca = stats[0].count[p];
                var cb = stats[1].count[p];
                if (!ca || !cb) continue;
                var gap = Math.abs(
                    Math.min(STAMINA_FULL, stats[0].stamina[p]) -
                    Math.min(STAMINA_FULL, stats[1].stamina[p])
                );
                if (ca === cb) {
                    staminaPair += gap;
                    continue;
                }
                staminaCover += gap;

                // 轮换是否安排对了：人多的那队负责轮换，人少的那队要留体能最好的人
                var few = ca < cb ? 0 : 1;
                var many = 1 - few;
                var fewCount = stats[few].count[p];
                var manyCount = stats[many].count[p];
                var manySum = stats[many].stamina[p];
                // 只有 1 个人顶的位置：他比人多那队的平均水平还差，就说明分反了
                if (fewCount === 1) {
                    var manyAvg = manySum / manyCount;
                    if (stats[few].stamina[p] < manyAvg) {
                        rotateCost += manyAvg - stats[few].stamina[p];
                    }
                }
                // 人多那队合起来撑不满一场，轮换就白搭
                if (manyCount >= 2 && manySum < STAMINA_FULL) {
                    rotateCost += STAMINA_FULL - manySum;
                }
            }
        }

        var catSpread = 0;
        for (k = 0; k < CATEGORIES.length; k++) {
            if (CATEGORIES[k] === 'stamina') continue; // 体能单独作为优先级处理
            var mx = -Infinity;
            var mn = Infinity;
            for (i = 0; i < n; i++) {
                var v = stats[i].cats[k];
                if (v > mx) mx = v;
                if (v < mn) mn = v;
            }
            catSpread += mx - mn;
        }

        var totals = [];
        var staminaSums = [];
        var heightAvgs = [];
        var heightKnown = true;
        for (i = 0; i < n; i++) {
            totals.push(stats[i].total);
            staminaSums.push(stats[i].staminaSum);
            if (stats[i].heightCount) heightAvgs.push(stats[i].heightSum / stats[i].heightCount);
            else {
                heightAvgs.push(null);
                heightKnown = false;
            }
        }

        var maxTotal = Math.max.apply(null, totals);
        var minTotal = Math.min.apply(null, totals);
        var abilitySpread = maxTotal - minTotal;

        // 场上永远是同等人数对打，所以真正要比的是人均能力，不是总量
        var avgTotals = [];
        var maxAvg = -Infinity;
        var minAvg = Infinity;
        var sizes = [];
        for (i = 0; i < n; i++) {
            var size = teams[i].length;
            var avg = size ? totals[i] / size : 0;
            sizes.push(size);
            avgTotals.push(avg);
            if (avg > maxAvg) maxAvg = avg;
            if (avg < minAvg) minAvg = avg;
        }
        var avgSpread = maxAvg - minAvg;

        var heightSpread = 0;
        if (heightKnown) {
            heightSpread = Math.max.apply(null, heightAvgs) - Math.min.apply(null, heightAvgs);
        }

        return {
            stats: stats,
            sizes: sizes,
            posSpread: posSpread,
            abilitySpread: abilitySpread,
            avgTotals: avgTotals,
            avgSpread: avgSpread,
            avgBucket: Math.floor(avgSpread / AVG_BUCKET),
            bucket: Math.floor(abilitySpread / ABILITY_BUCKET),
            staminaCover: staminaCover,
            staminaPair: staminaPair,
            rotateCost: rotateCost,
            staminaDiff: Math.max.apply(null, staminaSums) - Math.min.apply(null, staminaSums),
            heightSpread: heightSpread,
            heightKnown: heightKnown,
            catSpread: catSpread,
            totals: totals,
            staminaSums: staminaSums,
            heightAvgs: heightAvgs
        };
    }

    /**
     * 比较用的键顺序（依次比较，前一项相同才看后一项）
     * 能力一律按"人均"比（场上同时在场人数相同，比总量对人多那队不公平）
     * 全场 2 队：位置人数 > 轮换安排（体能差的去人多那队）> 人均能力档 > 对位体能 > 体能总量 > 其余五项
     * 半场 3 队：位置人数 > 人均能力档 > 平均身高 > 人均能力值 > 其余五项
     * 注意：位置人数是硬约束，任何批次都不允许为了能力或体能去让步（在 splitMany 里用 maxPosDiff 卡死）
     */
    function keyOrder(mode, teamCount) {
        if (teamCount > 2) {
            return ['posSpread', 'avgBucket', 'heightSpread', 'avgSpread', 'catSpread'];
        }
        if (mode === 'ability') {
            // 只在"位置差已经卡死"的批次里用：先压人均能力，再看体能
            return ['avgBucket', 'posSpread', 'rotateCost', 'staminaPair', 'staminaDiff', 'catSpread'];
        }
        return ['posSpread', 'rotateCost', 'avgBucket', 'staminaPair', 'staminaDiff', 'catSpread'];
    }

    // 字典序比较：负数表示 x 更优
    function compare(x, y, mode, teamCount) {
        var keys = keyOrder(mode, teamCount || 2);
        for (var i = 0; i < keys.length; i++) {
            var d = x[keys[i]] - y[keys[i]];
            if (d !== 0) return d;
        }
        return 0;
    }

    /**
     * 第二步：任意两队之间两两等量交换的局部搜索
     * maxPosDiff 为位置差上限、maxAbilityDiff 为能力差上限（超过就算不可行，先把它们压回来）
     */
    function optimize(teams, options) {
        options = options || {};
        var mode = options.mode || 'position';
        var teamCount = teams.length;
        var cap = options.maxPosDiff;
        var abilityCap = options.maxAbilityDiff;
        var maxRounds = options.maxRounds || 60;
        var current = measure(teams);
        var round;
        var a;
        var b;
        var i;
        var j;

        // 越界多少：位置差是硬约束，权重放大，保证先回位置可行域
        // 能力上限按人均口径（metrics.avgSpread），和最终挑方案的口径一致
        function excess(metrics) {
            var over = 0;
            if (cap !== undefined) over += Math.max(0, metrics.posSpread - cap) * 1e5;
            if (abilityCap !== undefined) over += Math.max(0, metrics.avgSpread - abilityCap) * 1e3;
            return over;
        }

        function feasible(metrics) {
            return excess(metrics) === 0;
        }

        for (round = 0; round < maxRounds; round++) {
            var improved = false;

            for (a = 0; a < teamCount; a++) {
                for (b = a + 1; b < teamCount; b++) {
                    var ta = teams[a];
                    var tb = teams[b];

                    for (i = 0; i < ta.length; i++) {
                        for (j = 0; j < tb.length; j++) {
                            var x = ta[i];
                            var y = tb[j];
                            ta[i] = y;
                            tb[j] = x;

                            var next = measure(teams);
                            var accept;

                            if (!feasible(current) || !feasible(next)) {
                                // 还有超限：只接受往可行域靠近的走法
                                accept = excess(next) < excess(current);
                            } else {
                                accept = compare(next, current, mode, teamCount) < 0;
                            }

                            if (accept) {
                                current = next;
                                improved = true;
                            } else {
                                ta[i] = x;
                                tb[j] = y;
                            }
                        }
                    }
                }
            }

            if (!improved) break;
        }

        return current;
    }

    function countPositions(team) {
        var result = {};
        POSITIONS.forEach(function (pos) {
            result[pos] = 0;
        });
        result[UNKNOWN] = 0;
        team.forEach(function (entry) {
            result[posName(entry.pi)]++;
        });
        return result;
    }

    function staminaByPosition(team) {
        var result = {};
        POSITIONS.forEach(function (pos) {
            result[pos] = 0;
        });
        result[UNKNOWN] = 0;
        team.forEach(function (entry) {
            result[posName(entry.pi)] += entry.stamina;
        });
        return result;
    }

    // 该位置“能顶住的体能”：一个人就是他自己，多人合计但最多算到 100（够打满就行）
    function coverByPosition(team) {
        var sums = staminaByPosition(team);
        var result = {};
        Object.keys(sums).forEach(function (pos) {
            result[pos] = Math.min(STAMINA_FULL, sums[pos]);
        });
        return result;
    }

    function heightByPosition(team) {
        var sums = {};
        var counts = {};
        POSITIONS.forEach(function (pos) {
            sums[pos] = 0;
            counts[pos] = 0;
        });
        team.forEach(function (entry) {
            var pos = posName(entry.pi);
            if (entry.height > 0) {
                sums[pos] += entry.height;
                counts[pos]++;
            }
        });
        var result = {};
        Object.keys(sums).forEach(function (pos) {
            result[pos] = counts[pos] ? sums[pos] / counts[pos] : 0;
        });
        return result;
    }

    function averageByCategory(team) {
        var size = team.length || 1;
        return CATEGORIES.map(function (key) {
            var sum = 0;
            team.forEach(function (entry) {
                sum += num(entry.player[key]);
            });
            return Math.round((sum / size) * 10) / 10;
        });
    }

    function sortTeam(team) {
        var order = { C: 0, PF: 1, SF: 2, SG: 3, PG: 4, UNK: 5 };
        return team.slice().sort(function (x, y) {
            var dx = order[posName(x.pi)];
            var dy = order[posName(y.pi)];
            if (dx !== dy) return dx - dy;
            return y.total - x.total;
        });
    }

    function buildResult(teams, metrics, mode) {
        var m = metrics || measure(teams);
        var teamCount = teams.length;
        var letters = 'ABCD';
        var maxAvg = Math.max.apply(null, m.avgTotals);
        // 每队按位置排序后展示，统计仍按原来的下标对应；队伍按人均能力从高到低排
        var order = teams.map(function (team, idx) { return { team: sortTeam(team), stat: m.stats[idx], idx: idx }; });
        order.sort(function (x, y) {
            var ax = x.team.length ? x.stat.total / x.team.length : 0;
            var ay = y.team.length ? y.stat.total / y.team.length : 0;
            if (ay !== ax) return ay - ax;
            return y.stat.total - x.stat.total;
        });

        var posMin = 0;
        var p;
        var i;
        for (p = 0; p < POS_TOTAL; p++) {
            var sum = 0;
            for (i = 0; i < teamCount; i++) sum += m.stats[i].count[p];
            posMin += (sum % teamCount) === 0 ? 0 : 1;
        }

        var teamMeta = order.map(function (item, idx) {
            var stat = item.stat;
            var size = item.team.length;
            return {
                key: (letters[idx] || 'X').toLowerCase(),
                letter: letters[idx] || 'X',
                size: size,
                total: stat.total,
                average: size ? Math.round(stat.total / size) : 0,
                stamina: stat.staminaSum,
                avgStamina: size ? Math.round(stat.staminaSum / size) : 0,
                lowStamina: stat.low,
                avgHeight: stat.heightCount ? Math.round(stat.heightSum / stat.heightCount) : null,
                heightCount: stat.heightCount,
                counts: countPositions(item.team),
                posStamina: staminaByPosition(item.team),
                posCover: coverByPosition(item.team),
                posHeight: heightByPosition(item.team),
                avgCats: averageByCategory(item.team)
            };
        });

        return {
            teams: order.map(function (item) { return item.team.map(function (entry) { return entry.player; }); }),
            meta: {
                mode: mode || 'position',
                teamCount: teamCount,
                teams: teamMeta,
                diff: m.abilitySpread,
                abilityBucket: m.bucket,
                ratio: maxAvg > 0 ? m.abilitySpread / maxAvg : 0,
                avgDiff: m.avgSpread,
                avgBucket: m.avgBucket,
                avgRatio: maxAvg > 0 ? m.avgSpread / maxAvg : 0,
                avgA: m.avgTotals,
                posDiff: m.posSpread,
                posMin: posMin,
                staminaCoverDiff: m.staminaCover,
                staminaPairDiff: m.staminaPair,
                rotateCost: m.rotateCost,
                staminaDiff: m.staminaDiff,
                staminaFull: STAMINA_FULL,
                heightSpread: m.heightSpread,
                heightKnown: m.heightKnown,
                catSpread: m.catSpread,
                lowThreshold: LOW_STAMINA,
                heightTolerance: HEIGHT_TOLERANCE
            }
        };
    }

    /**
     * 主入口
     * @param {Array} players 球员数组
     * @param {Object} options { teams: 2|3（默认 2）；randomSeed: 随机铺底；jitter: 排序键扰动；
     *                           mode: 'position' | 'ability' | 'stamina'；
     *                           maxPosDiff: 位置差上限；maxAbilityDiff: 能力差上限 }
     * @returns {{teams: Array<Array>, meta: Object}}
     */
    function split(players, options) {
        options = options || {};
        var teamCount = Math.max(2, Math.min(4, Math.round(num(options.teams) || 2)));
        var jitter = num(options.jitter);
        var entries = (players || []).map(function (player) {
            return toEntry(player, jitter);
        });

        if (entries.length < teamCount) {
            // 人不够分，尽量分（会有队空着）
            var few = emptyTeams(teamCount);
            entries.forEach(function (entry, idx) {
                few[idx % teamCount].push(entry);
            });
            return buildResult(few, null, options.mode);
        }

        var seeded = options.randomSeed ? randomSeed(entries, teamCount) : seed(entries, teamCount);
        var metrics = optimize(seeded, {
            mode: options.mode,
            maxPosDiff: options.maxPosDiff,
            maxAbilityDiff: options.maxAbilityDiff
        });
        return buildResult(seeded, metrics, options.mode);
    }

    // 按 meta 上的指标做同样的字典序比较（mode 显式传入，避免不同批次混在一起比时口径不一致）
    function compareMeta(x, y, mode) {
        var keys;
        if (x.teamCount > 2) {
            keys = ['posDiff', 'avgBucket', 'heightSpread', 'avgDiff', 'catSpread'];
        } else if (mode === 'ability') {
            keys = ['avgBucket', 'posDiff', 'rotateCost', 'staminaPairDiff', 'staminaDiff', 'catSpread'];
        } else {
            keys = ['posDiff', 'rotateCost', 'avgBucket', 'staminaPairDiff', 'staminaDiff', 'catSpread'];
        }
        for (var i = 0; i < keys.length; i++) {
            var d = (x[keys[i]] || 0) - (y[keys[i]] || 0);
            if (d !== 0) return d;
        }
        return 0;
    }

    // 这套人本来就躲不掉的位置人数极差（每个除不尽的位至少差 1）
    function minPosDiffOf(players, teamCount) {
        var tc = Math.max(2, Math.min(4, Math.round(num(teamCount) || 2)));
        var counts = [];
        var i;
        for (i = 0; i < POS_TOTAL; i++) counts.push(0);
        (players || []).forEach(function (player) {
            counts[posIndexOf(player)]++;
        });

        var sum = 0;
        for (i = 0; i < POS_TOTAL; i++) sum += (counts[i] % tc) === 0 ? 0 : 1;
        return sum;
    }

    /**
     * 多跑几次，供“换个分法”挑选。
     * 位置人数是硬约束：先按“位置优先”跑一批，拿到能到达的最好位置差；
     * 之后所有批次都用 maxPosDiff 卡在这个位置差上，只在“位置已经一样平”的前提下
     * 去优化轮换安排和能力平衡——不会再出现“为了能力让步位置”的分法。
     */
    function splitMany(players, options) {
        options = options || {};
        var teamCount = Math.max(2, Math.min(4, Math.round(num(options.teams) || 2)));
        var attempts = Math.max(2, Math.round(num(options.attempts) || 8));
        var i;

        // 用“位置优先”的口径统一比较所有批次的结果
        var byMeta = function (x, y) { return compareMeta(x.meta, y.meta, 'position'); };

        // 第一批：位置优先（位置差先压到能到的最小）
        var pool = [split(players, { teams: teamCount })];
        for (i = 1; i < attempts; i++) {
            pool.push(split(players, { teams: teamCount, randomSeed: true }));
        }
        pool.sort(byMeta);
        var bestPos = pool[0].meta.posDiff;

        // 第二批：位置差卡死不动，把人均能力压到最低
        var smaller = Math.max(1, Math.ceil(attempts / 2));
        for (i = 0; i < smaller; i++) {
            pool.push(split(players, {
                teams: teamCount,
                mode: 'ability',
                randomSeed: i > 0,
                maxPosDiff: bestPos
            }));
        }

        pool.sort(byMeta);
        return pool;
    }

    return {
        CATEGORIES: CATEGORIES,
        POSITIONS: POSITIONS,
        LOW_STAMINA: LOW_STAMINA,
        STAMINA_FULL: STAMINA_FULL,
        ABILITY_BUCKET: ABILITY_BUCKET,
        AVG_BUCKET: AVG_BUCKET,
        POSITION_SLACK: POSITION_SLACK,
        HEIGHT_TOLERANCE: HEIGHT_TOLERANCE,
        totalOf: totalOf,
        staminaOf: staminaOf,
        heightOf: heightOf,
        minPosDiffOf: minPosDiffOf,
        split: split,
        splitMany: splitMany
    };
});
