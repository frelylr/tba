/**
 * 分组功能交互层
 * 流程：点「分组」进入选人模式 → 点球员卡选中 → 选全场(2队)/半场(3队) → 开始分组 → 展示均衡分队
 * 位置按大类算：中锋 C / 锋线 SF·PF / 后卫 SG·PG（细分位置只在球员身上展示）
 * 全场 2 队：位置（硬约束）→ 中锋按体能轮换 → 后卫按能力配对 → 全队人均（差额由锋线补平）→ 体能
 * 半场 3 队：位置 > 能力 > 身高（三队，不轮换，体能不计）
 */
(function () {
    'use strict';

    // 位置大类：分组和结果面板都按这三类统计
    var CLASS_ORDER = ['C', 'F', 'G'];
    var CLASS_LABELS = { C: '中锋', F: '锋线', G: '后卫', UNK: '未知' };
    var CLASS_TIPS = { C: '中锋', F: '锋线（小前 SF + 大前 PF）', G: '后卫（分卫 SG + 控卫 PG）', UNK: '未填位置' };
    // 全场 2 队的三个位置各有分工：中锋按体能轮换、后卫按能力配对随机拆、锋线负责补平全队人均
    var ROLE_TAGS = {
        C: { text: '轮换', tip: '中锋只有一个坑位：体能最好的单人打满，其余去人多的那队轮换' },
        F: { text: '补偿', tip: '锋线负责把两队的全队人均补平：后卫/中锋差多少，这里就补多少' },
        G: { text: '配对', tip: '后卫按能力从高到低两两配对，每对拆到两队、左右随机（强后卫带弱前锋）' }
    };
    var CATEGORY_LABELS = ['进攻', '防守', '体能', '意识', '韧性', '稳定性'];
    var TEAM_COLORS = { a: '#ff6b35', b: '#4361ee', c: '#16a34a' };
    var TEAM_TINTS = { a: 'rgba(255, 107, 53, 0.18)', b: 'rgba(67, 97, 238, 0.18)', c: 'rgba(22, 163, 74, 0.18)' };
    var MODE_KEY = 'tba:groupTeamCount';

    var state = {
        active: false,
        selected: new Set(),
        chart: null,
        seen: new Set(),     // 本次分组已经出现过的分法，换分法时不重复
        lastKey: null,
        teamCount: readMode()
    };

    var el = {};
    var toastTimer = null;

    // 球员标识统一走 id（姓名可能重名），老数据没有 id 时退回姓名
    function pidOf(player) {
        if (!player) return '';
        return String(player.id != null ? player.id : player.name);
    }

    // script.js 渲染卡片时会读这里，保证排序/搜索后选中态不丢
    window.tbaGrouping = {
        isSelected: function (name) {
            return state.selected.has(name);
        },
        // 球员被删掉后把他从已选里去掉，免得人数对不上
        forget: function (name) {
            if (state.selected.delete(name)) {
                syncCards();
                updateCount();
            }
        }
    };

    document.addEventListener('DOMContentLoaded', init);

    function readMode() {
        try {
            return parseInt(window.localStorage.getItem(MODE_KEY), 10) === 3 ? 3 : 2;
        } catch (e) {
            return 2;
        }
    }

    function saveMode(value) {
        try {
            window.localStorage.setItem(MODE_KEY, String(value));
        } catch (e) { /* 隐私模式下忽略 */ }
    }

    function minPlayers() {
        return state.teamCount === 3 ? 6 : 4;
    }

    function modeLabel(teams) {
        return (teams || state.teamCount) === 3 ? '半场 · 3 队' : '全场 · 2 队';
    }

    function init() {
        el.enterBtn = document.getElementById('groupModeBtn');
        if (!el.enterBtn) return;

        el.toolbar = document.getElementById('groupToolbar');
        el.count = document.getElementById('groupCount');
        el.result = document.getElementById('groupResult');
        el.list = document.getElementById('playerList');

        el.enterBtn.addEventListener('click', enterMode);
        document.getElementById('btnSelectAll').addEventListener('click', selectAllVisible);
        document.getElementById('btnClearSel').addEventListener('click', clearSelection);
        document.getElementById('btnExitGroup').addEventListener('click', exitMode);
        document.getElementById('btnDoGroup').addEventListener('click', doGroup);
        el.list.addEventListener('click', onListClick);

        // 工具条里和结果卡里的模式开关都走这一个委托
        document.addEventListener('click', function (event) {
            var chip = event.target.closest ? event.target.closest('.mode-chip') : null;
            if (!chip) return;
            setMode(parseInt(chip.dataset.teams, 10) === 3 ? 3 : 2);
        });

        syncModeChips();
        updateCount();
    }

    function getPlayers() {
        return typeof allPlayers !== 'undefined' && Array.isArray(allPlayers) ? allPlayers : [];
    }

    function selectedPlayers() {
        return getPlayers().filter(function (player) {
            return state.selected.has(pidOf(player));
        });
    }

    function scrollToEl(node, offset) {
        if (!node) return;
        var top = node.getBoundingClientRect().top + window.pageYOffset - (offset || 16);
        window.scrollTo(0, Math.max(0, top));
    }

    function enterMode() {
        state.active = true;
        document.body.classList.add('grouping-mode');
        el.enterBtn.classList.add('is-active');
        el.toolbar.hidden = false;
        el.result.hidden = true;
        destroyChart();
        syncCards();
        syncModeChips();
        updateCount();
        scrollToEl(el.toolbar, 12);
    }

    function exitMode() {
        state.active = false;
        document.body.classList.remove('grouping-mode');
        el.enterBtn.classList.remove('is-active');
        el.toolbar.hidden = true;
    }

    // 切换全场 / 半场：已出结果就按新人数组重算
    function setMode(teams) {
        if (teams === state.teamCount) return;

        state.teamCount = teams;
        saveMode(teams);
        syncModeChips();
        updateCount();

        if (!el.result.hidden) {
            var players = selectedPlayers();
            if (players.length >= minPlayers()) {
                showResult(players);
                scrollToEl(el.result, 16);
            } else {
                el.result.hidden = true;
                destroyChart();
                toast('人数不够分成 ' + teams + ' 队，请重新选人');
            }
            return;
        }

        if (state.active) {
            toast('已切换为' + modeLabel());
        }
    }

    function syncModeChips() {
        var chips = document.querySelectorAll('.mode-chip');
        for (var i = 0; i < chips.length; i++) {
            chips[i].classList.toggle('is-on', parseInt(chips[i].dataset.teams, 10) === state.teamCount);
        }
    }

    function onListClick(event) {
        if (!state.active) return;
        var card = event.target.closest('.player-card');
        if (!card || !card.dataset.pid) return;

        var key = card.dataset.pid;
        if (state.selected.has(key)) {
            state.selected.delete(key);
            card.classList.remove('selected');
        } else {
            state.selected.add(key);
            card.classList.add('selected');
        }
        updateCount();
    }

    function selectAllVisible() {
        var cards = el.list.querySelectorAll('.player-card');
        for (var i = 0; i < cards.length; i++) {
            var key = cards[i].dataset.pid;
            if (!key) continue;
            state.selected.add(key);
            cards[i].classList.add('selected');
        }
        updateCount();
    }

    function clearSelection() {
        state.selected.clear();
        syncCards();
        updateCount();
    }

    // 让卡片选中态与 state 保持一致（排序、搜索、清空后调用）
    function syncCards() {
        var cards = el.list.querySelectorAll('.player-card');
        for (var i = 0; i < cards.length; i++) {
            cards[i].classList.toggle('selected', state.selected.has(cards[i].dataset.pid));
        }
    }

    function updateCount() {
        var n = state.selected.size;
        var teams = state.teamCount;
        el.count.textContent = n;

        var hint = el.toolbar.querySelector('.group-hint');
        if (hint) {
            if (n === 0) {
                hint.textContent = teams === 3
                    ? '点球员卡选人，半场三队，按中锋/锋线/后卫、能力均值、身高分配'
                    : '点球员卡选人，全场两队，按中锋/锋线/后卫、能力均值、体能分配';
            } else {
                var rest = n % teams;
                if (rest === 0) {
                    hint.textContent = teams === 3 ? '人数能被 3 整除，三队人数相同' : '人数为偶数，两队人数相同';
                } else if (teams === 3) {
                    hint.textContent = '人数除 3 余 ' + rest + '，分组后' + (rest === 1 ? '有一队' : '有两队') + '多 1 人';
                } else {
                    hint.textContent = '人数为奇数，分组后一队会多 1 人';
                }
            }
        }
        document.getElementById('btnDoGroup').classList.toggle('is-ready', n >= minPlayers());
    }

    function doGroup() {
        var players = selectedPlayers();

        if (players.length < minPlayers()) {
            toast('至少选择 ' + minPlayers() + ' 名球员才能分成 ' + state.teamCount + ' 队');
            return;
        }

        showResult(players);
        exitMode();
        scrollToEl(el.result, 16);
    }

    /**
     * 从候选池里挑出"同一档"的分法：位置人数、中锋轮换、后卫配对全部达标，
     * 全队人均差最多再多 4.2 分（后卫是随机拆的，个别搭配锋线补不平，会留下几分差值）。
     * 这一档里往往有好几种等价排法（后卫每对的左右方向、末位去谁那边），
     * 随机挑一个，避免每次点分组都是同一套人员搭配。
     */
    function pickResult(pool) {
        if (!pool.length) return null;
        var best = pool[0].meta;
        var half = best.teamCount > 2;
        var cands = pool.filter(function (item) {
            var m = item.meta;
            if (m.posDiff !== best.posDiff) return false;
            if (half) {
                return m.classAvgDiff <= best.classAvgDiff + 0.05
                    && m.heightSpread <= best.heightSpread + 2;
            }
            return m.rotateCost <= best.rotateCost
                && (m.orderDiff || 0) <= (best.orderDiff || 0)
                && m.avgDiff <= best.avgDiff + 4.2;
        });
        if (!cands.length) return pool[0];
        return cands[Math.floor(Math.random() * cands.length)];
    }

    function showResult(players) {
        // 多跑几次取最优：按优先级筛出同一档的分法，再在里面随机挑一个
        var result = pickResult(window.TbaBalance.splitMany(players, {
            teams: state.teamCount,
            attempts: state.teamCount === 3 ? 14 : 12
        }));

        state.seen = new Set();
        state.lastKey = teamKey(result);
        state.seen.add(state.lastKey);
        renderResult(result);
        return result;
    }

    // 队与队互换视为同一种分法：每队成员排序后，再对所有队排序，拼成规范化 key
    function teamKey(result) {
        return result.teams.map(function (team) {
            return team.map(function (player) { return pidOf(player); }).sort().join('|');
        }).sort().join('||');
    }

    function qualityOf(meta) {
        // 全场：中锋轮换 > 后卫配对 > 全队人均；半场：位置能力均值 > 均高
        return meta.teamCount > 2
            ? meta.classAvgDiff * 10 + meta.heightSpread
            : meta.rotateCost * 10000 + (meta.orderDiff || 0) * 100 + meta.avgDiff * 10 + meta.classStaminaDiff;
    }

    // 从候选里挑一套没出现过的；只要还在同一档里就等概率随机，不按分数排座次
    function pickCandidate(pool, allow) {
        var usable = pool.filter(function (result) { return allow(result.meta); });
        var seenKey = {};
        var distinct = [];
        usable.forEach(function (result) {
            var key = teamKey(result);
            if (seenKey[key]) return;
            seenKey[key] = true;
            distinct.push(result);
        });
        var fresh = distinct.filter(function (result) {
            var key = teamKey(result);
            return key !== state.lastKey && !state.seen.has(key);
        });

        if (!fresh.length) {
            fresh = distinct.filter(function (result) {
                return teamKey(result) !== state.lastKey;
            });
        }
        if (!fresh.length) return null;

        return fresh[Math.floor(Math.random() * fresh.length)];
    }

    /**
     * 换个分法：位置人数不动（位置是硬约束），中锋轮换不降级、后卫配对不破，
     * 全队人均别超过最优解太多；实在没有就退一档（人均多 8 分以内）。
     */
    function reshuffle(players) {
        var many = window.TbaBalance.splitMany(players, {
            teams: state.teamCount,
            attempts: state.teamCount === 3 ? 20 : 14
        });
        var best = many[0].meta;
        var half = state.teamCount > 2;
        var sameTier = [];
        var nextTier = [];

        many.forEach(function (result) {
            var meta = result.meta;
            if (meta.posDiff !== best.posDiff) return;

            if (half) {
                if (meta.classAvgDiff <= best.classAvgDiff + 0.05) {
                    sameTier.push(result);
                } else if (meta.classAvgDiff <= best.classAvgDiff + 5) {
                    nextTier.push(result);
                }
                return;
            }

            if (meta.rotateCost > best.rotateCost) return;
            if ((meta.orderDiff || 0) > (best.orderDiff || 0)) return;
            if (meta.avgDiff <= best.avgDiff + 4.2) {
                sameTier.push(result);
            } else if (meta.avgDiff <= best.avgDiff + 8) {
                nextTier.push(result);
            }
        });

        if (half) {
            return pickCandidate(sameTier, function (meta) {
                return meta.heightSpread <= best.heightSpread + 2;
            }) || pickCandidate(nextTier, function (meta) {
                return meta.heightSpread <= best.heightSpread + 5;
            }) || null;
        }

        return pickCandidate(sameTier, function (meta) {
            return meta.classStaminaDiff <= best.classStaminaDiff + 5;
        }) || pickCandidate(nextTier, function (meta) {
            return meta.classStaminaDiff <= best.classStaminaDiff + 15;
        }) || null;
    }

    function renderResult(result) {
        var meta = result.meta;
        var teams = meta.teams;
        var half = meta.teamCount > 2;
        var total = teams.reduce(function (sum, team) { return sum + team.size; }, 0);
        var extraPos = Math.max(0, meta.posDiff - meta.posMin);
        var chips = [];

        if (half) {
            chips.push(chipHTML('各位置能力均值差',
                meta.classAvgDiff < 0.05 ? '完全一致' : meta.classAvgDiff.toFixed(1) + ' 分',
                meta.classAvgDiff >= 10));
            chips.push(chipHTML('均高差',
                meta.heightKnown ? meta.heightSpread.toFixed(1) + ' cm' : '数据不足',
                meta.heightKnown && meta.heightSpread >= 2));
            chips.push(chipHTML('位置人数', extraPos ? '差 ' + meta.posDiff : '已摊平', extraPos >= 2));
            chips.push(chipHTML('人数', total + ' 人'));
        } else {
            // 1v2 的中锋（单人顶）是轮换优先、故意让位能力的，这里只统计体能差、不再单独出提示
            var evenStamina = 0;
            CLASS_ORDER.forEach(function (name) {
                var ca = teams[0].classes[name] || 0;
                var cb = teams[1].classes[name] || 0;
                var sa = teams[0].classStaminaAvg ? teams[0].classStaminaAvg[name] : null;
                var sb = teams[1].classStaminaAvg ? teams[1].classStaminaAvg[name] : null;
                // 只有中锋的 1v2 是"体能优先、故意让位能力"
                if (name === 'C' && ca && cb && Math.min(ca, cb) === 1 && ca !== cb) {
                    return;
                }
                if (sa !== null && sb !== null) evenStamina += Math.abs(sa - sb);
            });

            // 主指标改成全队人均：后卫按配对分、中锋按体能轮换，差额由锋线补平
            chips.push(chipHTML('全队人均差',
                meta.avgDiff < 0.05 ? '完全一致' : meta.avgDiff.toFixed(1) + ' 分', meta.avgDiff >= 5));
            chips.push(chipHTML('各位置体能均值差', evenStamina.toFixed(1) + ' 分', evenStamina >= 10));
            chips.push(chipHTML('位置人数', extraPos ? '差 ' + meta.posDiff : '已摊平', extraPos >= 2));
            chips.push(chipHTML('人数', total + ' 人'));
            if (teams[0].size !== teams[1].size) {
                chips.push(chipHTML('多一人', sizeNote(teams)));
            }
        }

        var compareHTML = comparePanelHTML(meta, half);
        var cardsHTML = teams.map(function (team, index) {
            return teamCardHTML(result.teams[index], team, meta);
        });

        el.result.innerHTML = ''
            + '<div class="group-result-inner">'
            + '  <div class="group-result-head">'
            + '    <div class="group-result-title">'
            + '      <h2>分组结果<span class="mode-tag">' + modeLabel(meta.teamCount) + '</span></h2>'
            + '      <div class="result-chips">' + chips.join('') + '</div>'
            + '    </div>'
            + '    <div class="group-result-actions">'
            + '      <div class="mode-switch" role="group" aria-label="切换赛制">'
            + '        <button type="button" class="mode-chip" data-teams="2">全场 · 2 队</button>'
            + '        <button type="button" class="mode-chip" data-teams="3">半场 · 3 队</button>'
            + '      </div>'
            + '      <button class="btn btn-ghost" data-action="reshuffle">重新分配</button>'
            + '      <button class="btn btn-ghost" data-action="reselect">重新选人</button>'
            + '      <button class="btn btn-ghost" data-action="close">收起</button>'
            + '    </div>'
            + '  </div>'
            + '  <div class="team-grid' + (half ? ' is-triple' : '') + '">'
            + cardsHTML.join('')
            + '  </div>'
            + '  <div class="compare-zone">'
            + classTableHTML(meta, half)
            + compareHTML
            + '  </div>'
            + '</div>';

        el.result.hidden = false;
        syncModeChips();
        el.result.querySelectorAll('[data-action]').forEach(function (btn) {
            btn.addEventListener('click', onResultAction);
        });
        renderCompareChart(meta);
    }

    function sizeNote(teams) {
        if (teams.length !== 2 || teams[0].size === teams[1].size) return '';
        var bigger = teams[0].size > teams[1].size ? teams[0] : teams[1];
        return bigger.letter + ' 队多 ' + Math.abs(teams[0].size - teams[1].size) + ' 人';
    }

    function chipHTML(label, value, wide) {
        return '<span class="result-chip' + (wide ? ' is-wide' : '') + '">'
            + '<span class="chip-label">' + label + '</span>'
            + '<strong>' + value + '</strong>'
            + '</span>';
    }

    /* ---------- 能力均值对比卡：雷达 + 每队均值 ---------- */

    function comparePanelHTML(meta, half) {
        var rows = meta.teams.map(function (team) {
            var stats = '平均 <strong>' + Math.round(team.average) + '</strong>';
            stats += half
                ? ' · 均高 <strong>' + (team.heightCount ? Math.round(team.avgHeight) + 'cm' : '—') + '</strong>'
                : ' · 体能 <strong>' + Math.round(team.avgStamina) + '</strong>';
            return ''
                + '<div class="compare-team team-' + team.key + '">'
                + '  <span class="compare-dot"></span>'
                + '  <span class="compare-name">' + team.letter + '队</span>'
                + '  <span class="compare-stats">' + stats + '</span>'
                + '</div>';
        }).join('');

        return ''
            + '<div class="team-compare is-card">'
            + '  <h3>' + (half ? '三队六维均值' : '两队六维均值') + '</h3>'
            + '  <div class="team-compare-chart"><canvas id="teamCompareChart"></canvas></div>'
            + '  <div class="compare-teams">' + rows + '</div>'
            + '</div>';
    }

    /* ---------- 位置大类：人数 / 能力均值 / 体能（或身高）对比 ---------- */

    function classTableHTML(meta, half) {
        var teams = meta.teams;
        var metrics = half
            ? [
                { key: 'count', label: '人数' },
                { key: 'ability', label: '能力均值' },
                { key: 'height', label: '均高' }
            ]
            : [
                { key: 'count', label: '人数' },
                { key: 'ability', label: '能力均值' },
                { key: 'stamina', label: '体能均值' }
            ];

        function valueOf(team, name, key) {
            if (name === '__total__') {
                if (key === 'count') return team.size;
                if (key === 'ability') return team.average;
                if (key === 'stamina') return team.avgStamina;
                if (key === 'height') return team.heightCount ? team.avgHeight : null;
                return null;
            }
            if (key === 'count') return team.classes[name] || 0;
            if (key === 'ability') return team.classAbility ? team.classAbility[name] : null;
            if (key === 'stamina') return team.classStaminaAvg ? team.classStaminaAvg[name] : null;
            if (key === 'height') return team.classHeight ? team.classHeight[name] : null;
            return null;
        }

        function fmt(key, value) {
            if (value === null || value === undefined) return null;
            if (key === 'count') return value + ' 人';
            if (key === 'height') return Math.round(value) + ' cm';
            return String(Math.round(value));
        }

        function diffOf(key, values, counts) {
            var arr = [];
            for (var i = 0; i < values.length; i++) {
                if (key === 'count') {
                    arr.push(values[i] || 0);
                } else if (counts[i] > 0 && values[i] !== null && values[i] !== undefined) {
                    arr.push(values[i]);
                }
            }
            if (arr.length < 2) return null;
            return Math.max.apply(null, arr) - Math.min.apply(null, arr);
        }

        function wideCls(key, diff) {
            var limit = key === 'count' ? 2 : (key === 'height' ? 2 : 10);
            return diff >= limit ? ' is-wide' : '';
        }

        function rowsFor(name, badgeHTML, counts, tag) {
            var total = name === '__total__';
            // 锋线是补偿项、后卫按配对分，这两行的能力均值差是"设计使然"，不标红
            var softAbility = name === 'F' || name === 'G';
            // 人数不平（有人数=1）的位置属于"靠轮换"的位置，整行都不比均值，避免反推出个人数值
            var present = counts.filter(function (c) { return c > 0; });
            var rotationClass = !total && present.length > 1
                && Math.min.apply(null, present) === 1
                && Math.max.apply(null, present) > Math.min.apply(null, present);
            var html = '';
            metrics.forEach(function (metric, mi) {
                // 只有能力值不能露：某个位置只有 1 个人时，"均值"就是那个人的能力值 → 显示「—」
                // （体能值本来就写在名单右侧，这里照常比较）
                var hidden = function (i) {
                    if (total) return false;
                    if (metric.key !== 'ability') return false;
                    return rotationClass || counts[i] < 2;
                };
                var values = teams.map(function (team) { return valueOf(team, name, metric.key); });
                var cells = values.map(function (value, i) {
                    if (!counts[i]) return '<td class="is-none">—</td>';
                    if (hidden(i)) return '<td class="is-none" title="该位置只有 1 人，单项数值不展示">—</td>';
                    var text = fmt(metric.key, value);
                    return '<td>' + (text === null ? '—' : text) + '</td>';
                }).join('');
                var visibleCounts = counts.map(function (c, i) { return hidden(i) ? 0 : c; });
                var diff = diffOf(metric.key, values, visibleCounts);
                var diffHTML = diff === null
                    ? '<td class="stamina-gap is-na">—</td>'
                    : '<td class="stamina-gap'
                        + ((softAbility && metric.key === 'ability') ? '' : wideCls(metric.key, diff))
                        + '">' + Math.round(diff) + '</td>';

                html += '<tr class="metric-row">'
                    + (mi === 0 ? '<td class="class-cell" rowspan="' + metrics.length + '">' + badgeHTML + tag + '</td>' : '')
                    + '<td class="metric-label">' + metric.label + '</td>'
                    + cells + diffHTML
                    + '</tr>';
            });
            return html;
        }

        var body = '';
        CLASS_ORDER.forEach(function (name) {
            var counts = teams.map(function (team) { return team.classes[name] || 0; });
            var present = counts.filter(function (c) { return c > 0; });
            var total = counts.reduce(function (sum, c) { return sum + c; }, 0);
            if (!total) return;

            var badgeHTML = '<span class="pos-badge pos-' + name.toLowerCase() + '" title="' + CLASS_TIPS[name] + '">'
                + CLASS_LABELS[name] + '</span>';
            var tag = '';
            if (present.length > 1 && Math.min.apply(null, present) !== Math.max.apply(null, present)) {
                tag += '<span class="stamina-tag" title="各队该位置人数不平，人少那队只能靠一个人顶">'
                    + Math.min.apply(null, present) + 'v' + Math.max.apply(null, present) + '</span>';
            }
            if (!half && ROLE_TAGS[name]) {
                tag += '<span class="role-tag" title="' + ROLE_TAGS[name].tip + '">' + ROLE_TAGS[name].text + '</span>';
            }
            body += rowsFor(name, badgeHTML, counts, tag);
        });

        // 合计：整队口径，方便和「位置均值」对照
        body += rowsFor('__total__', '<span class="class-total">全队</span>',
            teams.map(function () { return 1; }), '');

        var head = '<tr><th>位置</th><th>指标</th>'
            + teams.map(function (team) { return '<th>' + team.letter + ' 队</th>'; }).join('')
            + '<th>差</th></tr>';

        var note = half
            ? '优先级：位置人数 → 各位置能力均值 → 各位置均高。半场三队不轮换，体能不计入。'
                + '「差」是该指标三队之间的极差；人数 0 或 1 是无法再分的正常情况，能力差 ≥10 分、均高差 ≥2cm 标红。'
                + '每队各 1 人的位置（比如三队各 1 个中锋），均值由具体的人决定，怎么分都压不平，不计入标题里的总差。'
            : '优先级：位置人数 → 中锋轮换 → 后卫配对 → 全队人均（差额由锋线补平）→ 各位置体能均值。'
                + '中锋只有一个坑位：体能最好的那个单人打满全场，其余去人多的那队轮换，所以中锋能力均值天生会差开；'
                + '后卫按能力从高到低两两配对（第1-2名一对、第3-4名一对…），每对左右随机拆到两队，人数为奇数时多出的那个随机补位，不会有人永远绑定；';
                + '剩下的差额全由锋线承担（强后卫那队配弱一点的前锋），所以锋线这行差得多是正常的。'
                + '判断两队是否均衡，看最下面「全队」那一行的能力均值差；某个位置只有 1 人时，能力均值等于个人能力值，一律显示「—」。';

        return ''
            + '<div class="stamina-panel">'
            + '  <div class="stamina-panel-head">'
            + '    <h3>' + (half ? '位置人数 · 能力均值 · 均高' : '位置人数 · 能力均值 · 体能均值') + '</h3>'
            + '  </div>'
            + '  <table class="stamina-table class-table">'
            + '    <thead>' + head + '</thead>'
            + '    <tbody>' + body + '</tbody>'
            + '  </table>'
            + '  <p class="stamina-note">' + note + '</p>'
            + '</div>';
    }

    /* ---------- 队伍卡片 ---------- */

    function teamCardHTML(team, teamMeta, meta) {
        var half = meta.teamCount > 2;
        var lowThreshold = meta.lowThreshold || window.TbaBalance.LOW_STAMINA || 60;
        var avg = team.length ? Math.round(teamMeta.total / team.length) : 0;
        // 本队哪些位置大类的对位是「1 人顶 2 人以上」→ 人多那队该位置的人要轮换
        var rival = null;
        meta.teams.forEach(function (other) {
            if (other.key !== teamMeta.key) rival = other;
        });

        // 展示位置、头像、姓名、体能（半场换身高）和轮换提示；个人能力值不露出来，避免球员之间互相比较
        var playersHTML = team.map(function (player) {
            var staminaOfPlayer = window.TbaBalance.staminaOf(player);
            var heightOfPlayer = window.TbaBalance.heightOf(player);
            var cls = window.TbaBalance.className(player);
            var myCount = teamMeta.classes ? (teamMeta.classes[cls] || 0) : 0;
            var rivalCount = rival && rival.classes ? (rival.classes[cls] || 0) : 0;
            var coveredByOne = !half && rivalCount === 1 && myCount >= 2;
            var low = !half && (coveredByOne || staminaOfPlayer <= lowThreshold);

            var statHTML = half
                ? '<span class="team-player-stamina" title="身高">' + (heightOfPlayer ? '高 ' + heightOfPlayer : '高 —') + '</span>'
                : '<span class="team-player-stamina" title="体能">体 ' + staminaOfPlayer + '</span>';
            var chipHTML = low
                ? '<span class="rotate-chip" title="'
                    + (coveredByOne ? '对方这个位置只有 1 人，本队这几位轮换着上' : '体能偏低，建议安排轮换')
                    + '">轮换</span>'
                : '';

            return ''
                + '<li class="team-player' + (low ? ' is-low-stamina' : '') + '">'
                + '  <span class="pos-badge pos-' + String(player.position || '').toLowerCase() + '">' + (player.position || '—') + '</span>'
                + '  <img class="team-avatar" src="' + (window.tbaPhotoSrc ? window.tbaPhotoSrc(player.photo) : ('photo/' + player.photo)) + '" alt="' + player.name + '" loading="lazy" onerror="this.style.visibility=\'hidden\'">'
                + '  <span class="team-player-name">' + player.name + '</span>'
                + chipHTML
                + statHTML
                + '</li>';
        }).join('');

        var posHTML = CLASS_ORDER.map(function (name) {
            var count = teamMeta.classes[name] || 0;
            return '<span class="pos-pill' + (count === 0 ? ' empty' : '') + '" title="' + CLASS_TIPS[name] + '">'
                + CLASS_LABELS[name] + '×' + count + '</span>';
        }).join('');

        var kvs = '<span class="team-kv">人数 <b>' + team.length + '</b></span>'
            + '<span class="team-kv">平均 <b>' + avg + '</b></span>'
            + (half
                ? '<span class="team-kv">均高 <b>' + (teamMeta.heightCount ? Math.round(teamMeta.avgHeight) : '—') + '</b></span>'
                : '<span class="team-kv">体能 <b>' + Math.round(teamMeta.avgStamina) + '</b></span>');

        return ''
            + '<div class="team-card team-' + teamMeta.key + '">'
            + '  <div class="team-card-head">'
            + '    <span class="team-flag">' + teamMeta.letter + '</span>'
            + '    <div class="team-meta">'
            + '      <strong>' + teamMeta.letter + '队</strong>'
            + '      <div class="team-kvs">' + kvs + '</div>'
            + '    </div>'
            + '  </div>'
            + '  <ul class="team-players">' + playersHTML + '</ul>'
            + '  <div class="team-positions">' + posHTML + '</div>'
            + '</div>';
    }

    /* ---------- 雷达图 ---------- */

    function renderCompareChart(meta) {
        var canvas = document.getElementById('teamCompareChart');
        if (!canvas || typeof Chart === 'undefined') return;

        // 对比卡里的窄版：字号内边距收一点，图例改由卡片下方的队伍行承担
        var card = canvas.closest ? canvas.closest('.team-compare.is-card') : null;
        var compact = !!card;

        destroyChart();
        state.chart = new Chart(canvas.getContext('2d'), {
            type: 'radar',
            data: {
                labels: CATEGORY_LABELS,
                datasets: meta.teams.map(function (team) {
                    return {
                        label: team.letter + '队',
                        data: team.avgCats,
                        borderColor: TEAM_COLORS[team.key],
                        backgroundColor: TEAM_TINTS[team.key],
                        borderWidth: 2,
                        pointBackgroundColor: TEAM_COLORS[team.key],
                        pointRadius: 3,
                        pointHoverRadius: 5
                    };
                })
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                layout: {
                    padding: compact ? { top: 2, right: 4, bottom: 0, left: 4 } : 0
                },
                scales: {
                    r: {
                        angleLines: { display: true, color: 'rgba(0, 0, 0, 0.08)' },
                        suggestedMin: 0,
                        suggestedMax: 100,
                        ticks: { stepSize: 20, display: false },
                        grid: { color: 'rgba(0, 0, 0, 0.08)' },
                        pointLabels: { font: { size: compact ? 11 : 12, weight: '500' } }
                    }
                },
                plugins: {
                    legend: { display: !compact }
                }
            }
        });
    }

    function destroyChart() {
        if (state.chart) {
            state.chart.destroy();
            state.chart = null;
        }
    }

    function onResultAction(event) {
        var action = event.currentTarget.dataset.action;
        var players = selectedPlayers();

        if (action === 'reshuffle') {
            if (players.length < minPlayers()) {
                toast('球员已变化，请重新选人');
                return;
            }
            var result = reshuffle(players);
            if (!result) {
                toast('这套人已经换不出同样均衡的分法了，先收着打吧');
                return;
            }
            state.lastKey = teamKey(result);
            state.seen.add(state.lastKey);
            renderResult(result);
            scrollToEl(el.result, 16);
        } else if (action === 'reselect') {
            enterMode();
        } else if (action === 'close') {
            el.result.hidden = true;
            destroyChart();
        }
    }

    function toast(message) {
        var box = document.querySelector('.group-toast');
        if (!box) {
            box = document.createElement('div');
            box.className = 'group-toast';
            document.body.appendChild(box);
        }
        box.textContent = message;
        box.classList.remove('show');
        void box.offsetWidth; // 强制重排，保证过渡动画每次都能触发
        box.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            box.classList.remove('show');
        }, 2200);
    }
})();
