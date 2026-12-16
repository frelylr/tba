/**
 * TBA 分队算法（全场 2 队 / 半场 3 队）
 *
 * 优先级（依次比较，前一项相同才看后一项）：
 *   全场 2 队：位置 —— 能力值 —— 体能（先“断档”，再“对位”）—— 其余五项形状
 *   半场 3 队：位置 —— 能力值 —— 平均身高 —— 其余五项形状
 *
 * 位置：按「大类」算，不抠细分位置 —— 中锋 C / 锋线 SF+PF / 后卫 SG+PG 三类
 *   （实际打球时小前大前互换、分卫控卫互换都没问题，卡死五个细分位置反而分不匀）。
 *   每个大类在各队之间的人数差（最大减最小）尽量小，不可能再低时取理论最小值。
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
    // 细分位置只用于展示（球员身上的 PG/SG/SF/PF/C 标签）
    var POSITIONS = ['PG', 'SG', 'SF', 'PF', 'C'];
    // 分组只认这三类：中锋 / 锋线（小前+大前）/ 后卫（分卫+控卫）
    var POSITION_CLASSES = ['C', 'F', 'G'];
    var CLASS_OF = { C: 'C', PF: 'F', SF: 'F', SG: 'G', PG: 'G' };
    var UNKNOWN = 'UNK';
    var POS_TOTAL = POSITION_CLASSES.length + 1;
    // 轮换优先只针对中锋：场上只有一个中锋坑位，人少那队必须留体能最好的顶满，
    // 锋线/后卫人多可以互相顶，先比能力均值更合理。
    var ROTATION_CLASS = POSITION_CLASSES.indexOf('C');
    // 后卫走"配对"：能力从高到低两两配对，每对随机拆到两队，末位随机
    var GUARD_CLASS = POSITION_CLASSES.indexOf('G');
    // 锋线是唯一的补偿项：后卫/中锋让出来的差额由锋线吃掉，这里给它一个上限，别补偿到一边倒
    var COMPENSATE_CLASS = POSITION_CLASSES.indexOf('F');
    var COMPENSATE_LIMIT = 25;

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

    // 细分位置 → 位置大类下标（C / 锋线 / 后卫 / 未知）
    function classIndexOf(player) {
        var cls = player ? CLASS_OF[player.position] : null;
        var i = cls ? POSITION_CLASSES.indexOf(cls) : -1;
        return i < 0 ? POSITION_CLASSES.length : i;
    }

    function className(index) {
        return POSITION_CLASSES[index] || UNKNOWN;
    }

    function toEntry(player, jitter) {
        var total = totalOf(player);
        return {
            player: player,
            total: total,
            stamina: staminaOf(player),
            height: heightOf(player),
            pi: posIndexOf(player),
            // 分组用的位置大类（中锋 / 锋线 / 后卫），模糊化的就是这一层
            ci: classIndexOf(player),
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
     * 优先去「该位置大类人最少」的队，其次人最少的队，最后总能力最低的队。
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
                var c = counts[t][entry.ci];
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
            counts[pick][entry.ci]++;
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
            abSum: [],
            stamina: [],
            cats: [],
            total: 0,
            staminaSum: 0,
            low: 0,
            heightSum: 0,
            heightCount: 0
        };
        var i;

        for (i = 0; i < POS_TOTAL; i++) {
            s.stamina.push(0);
            s.abSum.push(0);
        }
        for (i = 0; i < CATEGORIES.length; i++) s.cats.push(0);

        for (i = 0; i < team.length; i++) {
            var entry = team[i];
            s.count[entry.ci]++;
            s.abSum[entry.ci] += entry.total;
            s.stamina[entry.ci] += entry.stamina;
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
     * 后卫配对方案：按能力降序两两配对（1-2、3-4、5-6……），
     * 每一对里「强的」和「弱的」各去一队，具体哪边随机；
     * 多出来的那一个（人数为奇数时）随机丢给还有名额的那队。
     * 这样既保证两队后卫实力接近，又不会出现"某两个人永远绑在一起"。
     */
    function pairPlan(counts) {
        var rem = [counts[0], counts[1]];
        var plan = [];
        var total = rem[0] + rem[1];
        var k;

        for (k = 0; k + 1 < total; k += 2) {
            var first;
            if (rem[0] > 0 && rem[1] > 0) {
                first = Math.random() < 0.5 ? 0 : 1;
            } else {
                // 有一边名额用完：这一对只能都塞给另一边，属于人数被位置卡死的极端情况
                first = rem[0] >= 2 ? 0 : (rem[1] >= 2 ? 1 : (rem[0] > 0 ? 0 : 1));
            }
            var second = 1 - first;
            if (rem[first] <= 0) {
                first = rem[0] > 0 ? 0 : 1;
                second = first;
            }
            if (rem[first] > 0) {
                rem[first]--;
                plan.push(first);
            }
            if (rem[second] > 0) {
                rem[second]--;
                plan.push(second);
            }
        }

        // 奇数人数：剩下的一个随机去还有空位的队
        if (plan.length < total) {
            var slot;
            if (rem[0] > 0 && rem[1] > 0) slot = Math.random() < 0.5 ? 0 : 1;
            else slot = rem[0] > 0 ? 0 : 1;
            plan.push(slot);
        }
        return plan;
    }

    /**
     * 配对违规数：每一对（1-2、3-4……）被拆到两队算合规，
     * 同一对落在同一队算一次违规，0 表示完全按配对规则分好了
     */
    function pairViolations(teams, stats) {
        if (!stats[0].count[GUARD_CLASS] || !stats[1].count[GUARD_CLASS]) return 0;

        var list = [];
        var i;
        for (i = 0; i < teams.length; i++) {
            var teamIndex = i;
            teams[i].forEach(function (entry) {
                if (entry.ci === GUARD_CLASS) list.push({ total: entry.total, team: teamIndex });
            });
        }
        list.sort(function (a, b) { return b.total - a.total; });

        var bad = 0;
        var k;
        for (k = 0; k + 1 < list.length; k += 2) {
            if (list[k].team === list[k + 1].team) bad++;
        }
        return bad;
    }

    /**
     * 把后卫按配对规则摆好（搜索可能卡在局部最优，这里直接摆），
     * 只动后卫，各队人数和位置人数都不变；之后再由锋线去补平均。
     */
    function applyPairs(teams) {
        if (teams.length !== 2) return teams;

        var counts = [0, 0];
        var i;
        for (i = 0; i < 2; i++) {
            teams[i].forEach(function (entry) {
                if (entry.ci === GUARD_CLASS) counts[i]++;
            });
        }
        if (!counts[0] || !counts[1]) return teams;

        var guards = [];
        for (i = 0; i < 2; i++) {
            teams[i].forEach(function (entry) {
                if (entry.ci === GUARD_CLASS) guards.push(entry);
            });
        }
        guards.sort(function (a, b) { return b.total - a.total; });

        var plan = pairPlan(counts);
        var next = [[], []];
        for (i = 0; i < 2; i++) {
            teams[i].forEach(function (entry) {
                if (entry.ci !== GUARD_CLASS) next[i].push(entry);
            });
        }
        for (i = 0; i < plan.length; i++) next[plan[i]].push(guards[i]);

        return next;
    }

    /**
     * 衡量一套分组
     * posSpread      各位置大类人数（中锋/锋线/后卫）极差之和（第一优先级，2 队时等于位置差）
     * classAvgSpread 同一大类里各队「能力均值」极差之和（第二优先级）
     * classStaminaSpread 同一大类里各队「体能均值」极差之和（第三优先级，全场 2 队）
     * sizes          各队人数
     * abilitySpread  各队总能力值的最大差（仅供参考，不参与排序）
     * avgTotals      各队人均能力值
     * avgSpread      人均能力值的最大差（排序用的能力口径）
     * avgBucket      人均能力差所在档（5 分一档）
     * bucket         总能力差所在档（10 分一档，内部备用）
     * staminaCover   人数不平的大类上，体能覆盖的差（断档风险，只算 2 队）
     * staminaPair    人数相同的大类上，体能覆盖的差（对位体能，只算 2 队）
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

        // 第二、三优先级：同一个大类里，各队的「能力均值」「体能均值」也要对得上
        // 只算至少两队都有人打的大类；只有一边有人的大类属于位置问题，交给 posSpread
        // 另外跳过「每队各 1 人」的大类：3 个人分 3 队，怎么排都是这 3 个人，均值差恒定，压不动
        var classAvgSpread = 0;
        var classStaminaSpread = 0;
        for (p = 0; p < POS_TOTAL; p++) {
            var avgHi = -Infinity;
            var avgLo = Infinity;
            var stHi = -Infinity;
            var stLo = Infinity;
            var present = 0;
            var allSingle = true;
            for (i = 0; i < n; i++) {
                var cnt = stats[i].count[p];
                if (!cnt) {
                    allSingle = false;
                    continue;
                }
                if (cnt !== 1) allSingle = false;
                present++;
                var avgP = stats[i].abSum[p] / cnt;
                var stP = stats[i].stamina[p] / cnt;
                if (avgP > avgHi) avgHi = avgP;
                if (avgP < avgLo) avgLo = avgP;
                if (stP > stHi) stHi = stP;
                if (stP < stLo) stLo = stP;
            }
            if (present >= 2 && !allSingle) {
                classAvgSpread += avgHi - avgLo;
                classStaminaSpread += stHi - stLo;
            }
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

                // 轮换安排只对中锋成立：一个坑位、谁顶谁打满，其他位置先看能力
                if (p !== ROTATION_CLASS) continue;

                // 人多的那队负责轮换，人少的那队要留体能最好的人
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

        // 后卫配对违规数 + 锋线补偿是否超出上限（都是 2 队全场专用）
        var orderCost = 0;
        var frontOver = 0;
        if (n === 2) {
            orderCost = pairViolations(teams, stats);
            if (stats[0].count[COMPENSATE_CLASS] && stats[1].count[COMPENSATE_CLASS]) {
                var frontA = stats[0].abSum[COMPENSATE_CLASS] / stats[0].count[COMPENSATE_CLASS];
                var frontB = stats[1].abSum[COMPENSATE_CLASS] / stats[1].count[COMPENSATE_CLASS];
                frontOver = Math.max(0, Math.abs(frontA - frontB) - COMPENSATE_LIMIT);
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
            classAvgSpread: classAvgSpread,
            classStaminaSpread: classStaminaSpread,
            abilitySpread: abilitySpread,
            avgTotals: avgTotals,
            avgSpread: avgSpread,
            avgBucket: Math.floor(avgSpread / AVG_BUCKET),
            bucket: Math.floor(abilitySpread / ABILITY_BUCKET),
            staminaCover: staminaCover,
            staminaPair: staminaPair,
            rotateCost: rotateCost,
            orderCost: orderCost,
            frontOver: frontOver,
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
     * 全场 2 队：位置人数 > 中锋轮换 > 后卫配对分配 > 锋线补偿是否超上限 > 全队人均能力 > 体能 > 其余
     *   位置人数：中锋 / 锋线 / 后卫三个大类的人数，不抠 PG/SG/SF/PF/C（硬约束）
     *   中锋轮换：中锋 1v2 时，体能最好的那个留给单人那队打满全场
     *   后卫配对：按能力两两配对，每对随机拆开，不会有人永远绑定
     *   全队人均：因为场上人数相同，两队比的是人均；差额全部由锋线去补（比如强后卫带弱前锋）
     * 半场 3 队：位置人数 > 位置能力均值 > 平均身高 > 全队人均能力 > 其余五项
     */
    function keyOrder(mode, teamCount) {
        if (teamCount > 2) {
            return ['posSpread', 'classAvgSpread', 'heightSpread', 'avgSpread', 'catSpread'];
        }
        // 中锋轮换 > 后卫配对 > 全队人均（差额由锋线补）> 锋线补偿别太夸张 > 体能
        return [
            'posSpread', 'rotateCost', 'orderCost',
            'avgBucket', 'avgSpread', 'frontOver', 'classStaminaSpread', 'staminaPair', 'staminaDiff', 'catSpread'
        ];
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
        // 锁住后卫：配对的左右方向已经定好，搜索只许动中锋和锋线，
        // 否则它会把后卫换回去"求最平衡"，配对随机性就被抹掉了
        var lockGuards = !!options.lockGuards;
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
                            if (lockGuards && (x.ci === GUARD_CLASS || y.ci === GUARD_CLASS)) continue;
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

    // 细分位置人数（C/PF/SF/SG/PG），只用于展示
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

    // 位置大类人数（中锋 / 锋线 / 后卫），分组就是按这个算的
    function countClasses(team) {
        var result = {};
        POSITION_CLASSES.forEach(function (name) {
            result[name] = 0;
        });
        result[UNKNOWN] = 0;
        team.forEach(function (entry) {
            result[className(entry.ci)]++;
        });
        return result;
    }

    function staminaByClass(team) {
        var result = {};
        POSITION_CLASSES.forEach(function (name) {
            result[name] = 0;
        });
        result[UNKNOWN] = 0;
        team.forEach(function (entry) {
            result[className(entry.ci)] += entry.stamina;
        });
        return result;
    }

    // 该大类“能顶住的体能”：一个人就是他自己，多人合计但最多算到 100（够打满就行）
    function coverByClass(team) {
        var sums = staminaByClass(team);
        var result = {};
        Object.keys(sums).forEach(function (name) {
            result[name] = Math.min(STAMINA_FULL, sums[name]);
        });
        return result;
    }

    // 每个位置大类的「人均能力」和「人均体能」，用来在结果里展示，也是第二、三优先级的口径
    function classAbilityAvg(team) {
        var sums = {};
        var counts = {};
        POSITION_CLASSES.forEach(function (name) {
            sums[name] = 0;
            counts[name] = 0;
        });
        team.forEach(function (entry) {
            var name = className(entry.ci);
            if (sums[name] === undefined) return;
            sums[name] += entry.total;
            counts[name]++;
        });
        var result = {};
        Object.keys(sums).forEach(function (name) {
            result[name] = counts[name] ? sums[name] / counts[name] : null;
        });
        return result;
    }

    function classStaminaAvg(team) {
        var sums = {};
        var counts = {};
        POSITION_CLASSES.forEach(function (name) {
            sums[name] = 0;
            counts[name] = 0;
        });
        team.forEach(function (entry) {
            var name = className(entry.ci);
            if (sums[name] === undefined) return;
            sums[name] += entry.stamina;
            counts[name]++;
        });
        var result = {};
        Object.keys(sums).forEach(function (name) {
            result[name] = counts[name] ? sums[name] / counts[name] : null;
        });
        return result;
    }

    function heightByClass(team) {
        var sums = {};
        var counts = {};
        POSITION_CLASSES.forEach(function (name) {
            sums[name] = 0;
            counts[name] = 0;
        });
        team.forEach(function (entry) {
            var name = className(entry.ci);
            if (entry.height > 0 && sums[name] !== undefined) {
                sums[name] += entry.height;
                counts[name]++;
            }
        });
        var result = {};
        Object.keys(sums).forEach(function (name) {
            result[name] = counts[name] ? sums[name] / counts[name] : 0;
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
                classes: countClasses(item.team),
                classStamina: staminaByClass(item.team),
                classCover: coverByClass(item.team),
                classHeight: heightByClass(item.team),
                classAbility: classAbilityAvg(item.team),
                classStaminaAvg: classStaminaAvg(item.team),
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
                classAvgDiff: m.classAvgSpread,
                classStaminaDiff: m.classStaminaSpread,
                staminaCoverDiff: m.staminaCover,
                staminaPairDiff: m.staminaPair,
                rotateCost: m.rotateCost,
                orderDiff: m.orderCost,
                frontOver: m.frontOver,
                frontLimit: COMPENSATE_LIMIT,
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
        var plan = {
            mode: options.mode,
            maxPosDiff: options.maxPosDiff,
            maxAbilityDiff: options.maxAbilityDiff
        };
        optimize(seeded, plan);

        // 全场 2 队：先把后卫按配对规则摆正（每对的左右方向随机），
        // 之后搜索只许动中锋和锋线，把全队人均补平——后卫的随机搭配不会再被改回去
        if (teamCount === 2) {
            var ordered = applyPairs(seeded);
            var locked = {
                mode: options.mode,
                maxPosDiff: options.maxPosDiff,
                maxAbilityDiff: options.maxAbilityDiff,
                lockGuards: true
            };
            return buildResult(ordered, optimize(ordered, locked), options.mode);
        }

        return buildResult(seeded, optimize(seeded, plan), options.mode);
    }

    // 按 meta 上的指标做同样的字典序比较（mode 显式传入，避免不同批次混在一起比时口径不一致）
    function compareMeta(x, y, mode) {
        var keys;
        if (x.teamCount > 2) {
            keys = ['posDiff', 'classAvgDiff', 'heightSpread', 'avgDiff', 'catSpread'];
        } else {
            keys = [
                'posDiff', 'rotateCost', 'orderDiff',
                'avgBucket', 'avgDiff', 'frontOver', 'classStaminaDiff', 'staminaPairDiff', 'staminaDiff', 'catSpread'
            ];
        }
        for (var i = 0; i < keys.length; i++) {
            var d = (x[keys[i]] || 0) - (y[keys[i]] || 0);
            if (d !== 0) return d;
        }
        return 0;
    }

    // 这套人本来就躲不掉的位置大类人数极差（每个除不尽的大类至少差 1）
    function minPosDiffOf(players, teamCount) {
        var tc = Math.max(2, Math.min(4, Math.round(num(teamCount) || 2)));
        var counts = [];
        var i;
        for (i = 0; i < POS_TOTAL; i++) counts.push(0);
        (players || []).forEach(function (player) {
            counts[classIndexOf(player)]++;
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
        POSITION_CLASSES: POSITION_CLASSES,
        CLASS_OF: CLASS_OF,
        LOW_STAMINA: LOW_STAMINA,
        STAMINA_FULL: STAMINA_FULL,
        ABILITY_BUCKET: ABILITY_BUCKET,
        AVG_BUCKET: AVG_BUCKET,
        POSITION_SLACK: POSITION_SLACK,
        HEIGHT_TOLERANCE: HEIGHT_TOLERANCE,
        totalOf: totalOf,
        staminaOf: staminaOf,
        heightOf: heightOf,
        classIndexOf: classIndexOf,
        className: className,
        minPosDiffOf: minPosDiffOf,
        split: split,
        splitMany: splitMany
    };
});
