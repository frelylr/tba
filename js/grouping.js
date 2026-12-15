/**
 * 分组功能交互层
 * 流程：点「分组」进入选人模式 → 点球员卡选中 → 选全场(2队)/半场(3队) → 开始分组 → 展示均衡分队
 * 全场：位置 > 能力 > 体能（体能看"对应位置能不能顶满"，体能差的靠轮换）
 * 半场：位置 > 能力 > 身高（三队，不轮换，体能不计）
 */
(function () {
    'use strict';

    var POSITION_ORDER = ['C', 'PF', 'SF', 'SG', 'PG'];
    var POSITION_LABELS = { PG: '控卫', SG: '分卫', SF: '小前', PF: '大前', C: '中锋' };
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

    // script.js 渲染卡片时会读这里，保证排序/搜索后选中态不丢
    window.tbaGrouping = {
        isSelected: function (name) {
            return state.selected.has(name);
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
            return state.selected.has(player.name);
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
        if (!card || !card.dataset.name) return;

        var name = card.dataset.name;
        if (state.selected.has(name)) {
            state.selected.delete(name);
            card.classList.remove('selected');
        } else {
            state.selected.add(name);
            card.classList.add('selected');
        }
        updateCount();
    }

    function selectAllVisible() {
        var cards = el.list.querySelectorAll('.player-card');
        for (var i = 0; i < cards.length; i++) {
            var name = cards[i].dataset.name;
            if (!name) continue;
            state.selected.add(name);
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
            cards[i].classList.toggle('selected', state.selected.has(cards[i].dataset.name));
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
                    ? '点球员卡选人，半场三队，按位置、能力均值、身高分配'
                    : '点球员卡选人，全场两队，按位置、能力均值、体能分配';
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

    function showResult(players) {
        // 多跑几次取最优：按 optOrder 的优先级逐级比较
        var result = window.TbaBalance.splitMany(players, {
            teams: state.teamCount,
            attempts: state.teamCount === 3 ? 14 : 12
        })[0];

        state.seen = new Set();
        state.lastKey = teamKey(result);
        state.seen.add(state.lastKey);
        renderResult(result);
        return result;
    }

    // 队与队互换视为同一种分法：每队成员排序后，再对所有队排序，拼成规范化 key
    function teamKey(result) {
        return result.teams.map(function (team) {
            return team.map(function (player) { return player.name; }).sort().join('|');
        }).sort().join('||');
    }

    function qualityOf(meta) {
        // 半场：均高差为主、人均能力差次之；全场：体能断档差为主、对位差次之
        return meta.teamCount > 2
            ? meta.heightSpread * 100 + meta.avgDiff
            : meta.staminaCoverDiff * 1000 + meta.staminaPairDiff;
    }

    // 从候选里挑一套没出现过的，优先级不降太狠的前提下保留一点随机性
    function pickCandidate(pool, allow) {
        var usable = pool.filter(function (result) { return allow(result.meta); });
        var fresh = usable.filter(function (result) {
            var key = teamKey(result);
            return key !== state.lastKey && !state.seen.has(key);
        });

        if (!fresh.length) {
            fresh = usable.filter(function (result) {
                return teamKey(result) !== state.lastKey;
            });
        }
        if (!fresh.length) return null;

        fresh.sort(function (x, y) {
            return qualityOf(x.meta) - qualityOf(y.meta);
        });

        var top = fresh.slice(0, Math.min(2, fresh.length));
        return top[Math.floor(Math.random() * top.length)];
    }

    /**
     * 换个分法：位置差不动（位置是硬约束），轮换安排不降级，能力差也别超过最优解太多，
     * 在这样的组合里换一套；实在没有就退一档（能力差多 10 分以内）。
     */
    function reshuffle(players) {
        var many = window.TbaBalance.splitMany(players, {
            teams: state.teamCount,
            attempts: state.teamCount === 3 ? 20 : 14
        });
        var best = many[0].meta;
        var sameTier = [];
        var nextTier = [];

        many.forEach(function (result) {
            var meta = result.meta;
            if (meta.posDiff !== best.posDiff) return;
            if (meta.avgBucket === best.avgBucket) {
                sameTier.push(result);
            } else if (meta.avgBucket === best.avgBucket + 1) {
                nextTier.push(result);
            }
        });

        if (state.teamCount > 2) {
            return pickCandidate(sameTier, function (meta) {
                return meta.heightSpread <= best.heightSpread + 2 && meta.avgDiff <= best.avgDiff + 1.5;
            }) || pickCandidate(nextTier, function (meta) {
                return meta.heightSpread <= best.heightSpread + 5 && meta.avgDiff <= best.avgDiff + 3;
            }) || null;
        }

        return pickCandidate(sameTier, function (meta) {
            return meta.rotateCost <= best.rotateCost
                && meta.staminaPairDiff <= best.staminaPairDiff + 30;
        }) || pickCandidate(nextTier, function (meta) {
            return meta.rotateCost <= best.rotateCost + 10
                && meta.staminaPairDiff <= best.staminaPairDiff + 60;
        }) || null;
    }

    function renderResult(result) {
        var meta = result.meta;
        var teams = meta.teams;
        var half = meta.teamCount > 2;
        var total = teams.reduce(function (sum, team) { return sum + team.size; }, 0);
        var extraPos = Math.max(0, meta.posDiff - meta.posMin);
        var bullets = [];

        if (half) {
            bullets.push(meta.avgDiff < 0.05
                ? '三队人均能力完全一致'
                : '人均能力差 <strong>' + meta.avgDiff.toFixed(1) + '</strong> 分（' + (meta.avgRatio * 100).toFixed(1) + '%）');
            bullets.push(meta.heightKnown
                ? '均高差 <strong>' + meta.heightSpread.toFixed(1) + '</strong> cm'
                : '身高数据不足，未参与分组');
            bullets.push(extraPos ? '位置差 ' + meta.posDiff + '（除不尽的位置没法再分）' : '位置已摊平');
            bullets.push('共 ' + total + ' 人');
        } else {
            bullets.push(meta.avgDiff < 0.05
                ? '两队人均能力完全一致，堪称完美划分'
                : '人均能力差 <strong>' + meta.avgDiff.toFixed(1) + '</strong> 分（' + (meta.avgRatio * 100).toFixed(1) + '%）');
            bullets.push('位置体能差 <strong>' + Math.round(meta.staminaCoverDiff) + '</strong> 分');
            bullets.push(extraPos ? '位置差 ' + meta.posDiff + '（除不尽的位置没法再分）' : '位置已摊平');
            bullets.push('共 ' + total + ' 人' + sizeNote(teams));
        }

        el.result.innerHTML = ''
            + '<div class="group-result-inner">'
            + '  <div class="group-result-head">'
            + '    <div class="group-result-title">'
            + '      <h2>分组结果<span class="mode-tag">' + modeLabel(meta.teamCount) + '</span></h2>'
            + '      <p class="group-result-sub">' + bullets.join(' · ') + '</p>'
            + '    </div>'
            + '    <div class="group-result-actions">'
            + '      <div class="mode-switch" role="group" aria-label="切换赛制">'
            + '        <button type="button" class="mode-chip" data-teams="2">全场 · 2 队</button>'
            + '        <button type="button" class="mode-chip" data-teams="3">半场 · 3 队</button>'
            + '      </div>'
            + '      <button class="btn btn-ghost" data-action="reshuffle">换个分法</button>'
            + '      <button class="btn btn-ghost" data-action="reselect">重新选人</button>'
            + '      <button class="btn btn-ghost" data-action="close">收起</button>'
            + '    </div>'
            + '  </div>'
            + '  <div class="team-grid' + (half ? ' is-triple' : '') + '">'
            + teams.map(function (team, index) {
                return teamCardHTML(result.teams[index], team, meta);
            }).join('')
            + '  </div>'
            + (half ? heightTableHTML(meta) : staminaTableHTML(meta))
            + '  <div class="team-compare">'
            + '    <h3>' + (half ? '三队能力均值对比' : '两队能力均值对比') + '</h3>'
            + '    <div class="team-compare-chart"><canvas id="teamCompareChart"></canvas></div>'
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
        return '，' + bigger.letter + ' 队多 ' + Math.abs(teams[0].size - teams[1].size) + ' 人';
    }

    /* ---------- 全场：对应位置体能对比 ---------- */

    function coverCellHTML(count, sum, full) {
        if (!count) return '<td class="is-none">0 人</td>';
        var cover = Math.min(full, sum);
        var thin = count === 1 && cover < full;
        var title = count === 1
            ? '该位置只有 1 人，只能靠他自己打满' + (thin ? '，体能 ' + cover + ' 分会顶不住' : '')
            : count + ' 人体能合计 ' + sum + '，够轮换';
        return '<td' + (thin ? ' class="is-thin"' : '') + ' title="' + title + '">'
            + count + ' 人 · ' + cover + (sum > full ? '+' : '')
            + '</td>';
    }

    function staminaTableHTML(meta) {
        var full = meta.staminaFull || 100;
        var teamA = meta.teams[0];
        var teamB = meta.teams[1];

        var rows = POSITION_ORDER.map(function (pos) {
            var countA = teamA.counts[pos] || 0;
            var countB = teamB.counts[pos] || 0;
            var coverA = teamA.posCover[pos] || 0;
            var coverB = teamB.posCover[pos] || 0;
            var comparable = countA > 0 && countB > 0;
            var gap = Math.abs(coverA - coverB);
            var uneven = comparable && countA !== countB;
            var gapHTML = comparable
                ? '<td class="stamina-gap' + (gap >= 20 ? ' is-wide' : '') + '">' + gap + '</td>'
                : '<td class="stamina-gap is-na">—</td>';
            var tag = uneven
                ? '<span class="stamina-tag" title="两队人数不平，人少那队只能靠一个人顶">'
                    + Math.min(countA, countB) + 'v' + Math.max(countA, countB) + '</span>'
                : '';

            return ''
                + '<tr' + (countA + countB === 0 ? ' class="is-empty"' : '') + '>'
                + '  <td><span class="pos-badge pos-' + pos.toLowerCase() + '">' + pos + '</span>' + tag + '</td>'
                + coverCellHTML(countA, teamA.posStamina[pos] || 0, full)
                + coverCellHTML(countB, teamB.posStamina[pos] || 0, full)
                + gapHTML
                + '</tr>';
        }).join('');

        return ''
            + '<div class="stamina-panel">'
            + '  <div class="stamina-panel-head">'
            + '    <h3>对应位置体能对比</h3>'
            + '    <p>一个人能打满全场记 ' + full + ' 分；只有 1 人的位置按他自己的体能算，2 人以上合计够 '
            + full + ' 就能轮换（显示 ' + full + '+）</p>'
            + '  </div>'
            + '  <table class="stamina-table">'
            + '    <thead><tr><th>位置</th><th>' + teamA.letter + ' 队</th><th>' + teamB.letter + ' 队</th><th>差</th></tr></thead>'
            + '    <tbody>' + rows
            + '      <tr class="is-sum">'
            + '        <td>合计</td>'
            + '        <td>' + teamA.size + ' 人 / 体能 ' + teamA.stamina + '</td>'
            + '        <td>' + teamB.size + ' 人 / 体能 ' + teamB.stamina + '</td>'
            + '        <td class="stamina-gap' + (meta.staminaCoverDiff >= 20 ? ' is-wide' : '') + '">'
            + Math.round(meta.staminaCoverDiff) + '</td>'
            + '      </tr>'
            + '    </tbody>'
            + '  </table>'
            + '  <p class="stamina-note">差只算两队都有人打的位置（一方 0 人属于位置问题，已算在位置差里）。'
            + '标 1v2 这类的是人数不平的位置：分法会把体能最好的那个人留给"只有一个人顶"的那队（他能打满），'
            + '体能差的两个分到人多那队轮换着上。体能 ' + meta.lowThreshold + ' 分以下的球员整行标出「轮换」。</p>'
            + '</div>';
    }

    /* ---------- 半场：位置人数 + 平均身高对比 ---------- */

    function heightTableHTML(meta) {
        var teams = meta.teams;
        var head = '<tr><th>位置</th>'
            + teams.map(function (team) { return '<th>' + team.letter + ' 队</th>'; }).join('')
            + '<th>差</th></tr>';

        var rows = POSITION_ORDER.map(function (pos) {
            var counts = teams.map(function (team) { return team.counts[pos] || 0; });
            var total = counts.reduce(function (sum, count) { return sum + count; }, 0);
            var diff = total ? Math.max.apply(null, counts) - Math.min.apply(null, counts) : 0;

            var cells = teams.map(function (team, index) {
                var count = counts[index];
                if (!count) return '<td class="is-none">—</td>';
                var height = (team.posHeight && team.posHeight[pos]) || null;
                var title = team.letter + ' 队 ' + POSITION_LABELS[pos] + ' ' + count + ' 人'
                    + (height ? '，均高 ' + height.toFixed(1) + 'cm' : '，无身高数据');
                return '<td title="' + title + '">' + count + ' 人'
                    + (height ? ' · ' + Math.round(height) : '') + '</td>';
            }).join('');

            return ''
                + '<tr' + (total ? '' : ' class="is-empty"') + '>'
                + '  <td><span class="pos-badge pos-' + pos.toLowerCase() + '">' + pos + '</span></td>'
                + cells
                + '<td class="stamina-gap' + (diff >= 2 ? ' is-wide' : '') + '">'
                + (total ? diff : '—') + '</td>'
                + '</tr>';
        }).join('');

        var sizes = teams.map(function (team) { return team.size; });
        var sizeCells = sizes.map(function (size) { return '<td>' + size + ' 人</td>'; }).join('');
        var sizeDiff = Math.max.apply(null, sizes) - Math.min.apply(null, sizes);
        var heightCells = teams.map(function (team) {
            return '<td>' + (team.heightCount ? Math.round(team.avgHeight) + ' cm' : '—') + '</td>';
        }).join('');

        var known = teams.reduce(function (sum, team) { return sum + team.heightCount; }, 0);
        var total = sizes.reduce(function (sum, size) { return sum + size; }, 0);
        var heightDiff = meta.heightKnown ? meta.heightSpread.toFixed(1) : '—';

        return ''
            + '<div class="stamina-panel">'
            + '  <div class="stamina-panel-head">'
            + '    <h3>位置人数与身高对比</h3>'
            + '    <p>半场三队不轮换，体能不计入；先把每个位置的人数摊匀，再看该位置的平均身高</p>'
            + '  </div>'
            + '  <table class="stamina-table">'
            + '    <thead>' + head + '</thead>'
            + '    <tbody>' + rows
            + '      <tr class="is-sum">'
            + '        <td>人数</td>' + sizeCells
            + '        <td class="stamina-gap">' + sizeDiff + '</td>'
            + '      </tr>'
            + '      <tr class="is-sum">'
            + '        <td>均高</td>' + heightCells
            + '        <td class="stamina-gap">' + heightDiff + '</td>'
            + '      </tr>'
            + '    </tbody>'
            + '  </table>'
            + '  <p class="stamina-note">「差」是该位置三队的人数极差，0 或 1 是无法再分的正常情况，≥2 会标红；'
            + '单元格里的数字是这个位置的平均身高（cm）。目前只有 ' + known + '/' + total
            + ' 人有身高数据，均高按已知的人算，没有数据的显示「—」。</p>'
            + '</div>';
    }

    /* ---------- 队伍卡片 ---------- */

    function teamCardHTML(team, teamMeta, meta) {
        var half = meta.teamCount > 2;
        var lowThreshold = meta.lowThreshold;
        var avg = team.length ? Math.round(teamMeta.total / team.length) : 0;

        var playersHTML = team.map(function (player) {
            var totalOfPlayer = window.TbaBalance.totalOf(player);
            var staminaOfPlayer = window.TbaBalance.staminaOf(player);
            var heightOfPlayer = window.TbaBalance.heightOf(player);
            var low = !half && staminaOfPlayer <= lowThreshold;

            var statHTML = half
                ? '<span class="team-player-stamina" title="身高">' + (heightOfPlayer ? '高 ' + heightOfPlayer : '高 —') + '</span>'
                : '<span class="team-player-stamina" title="体能">体 ' + staminaOfPlayer + '</span>';

            return ''
                + '<li class="team-player' + (low ? ' is-low-stamina' : '') + '">'
                + '  <span class="pos-badge pos-' + String(player.position || '').toLowerCase() + '">' + (player.position || '—') + '</span>'
                + '  <img class="team-avatar" src="photo/' + player.photo + '" alt="' + player.name + '" onerror="this.style.visibility=\'hidden\'">'
                + '  <span class="team-player-name">' + player.name + '</span>'
                + (low ? '<span class="rotate-chip" title="体能偏低，建议安排轮换">轮换</span>' : '')
                + statHTML
                + '  <span class="team-player-total">' + totalOfPlayer + '</span>'
                + '</li>';
        }).join('');

        var posHTML = POSITION_ORDER.map(function (pos) {
            var count = teamMeta.counts[pos] || 0;
            return '<span class="pos-pill' + (count === 0 ? ' empty' : '') + '" title="' + POSITION_LABELS[pos] + '">'
                + pos + '×' + count + '</span>';
        }).join('');

        var metaLine = half
            ? team.length + ' 人 · 平均 ' + avg + ' · 均高 ' + (teamMeta.heightCount ? Math.round(teamMeta.avgHeight) + 'cm' : '—')
                + ' · 总能力 ' + teamMeta.total
            : team.length + ' 人 · 平均 ' + avg + ' · 体能 ' + teamMeta.stamina + ' · 总能力 ' + teamMeta.total;

        return ''
            + '<div class="team-card team-' + teamMeta.key + '">'
            + '  <div class="team-card-head">'
            + '    <span class="team-flag">' + teamMeta.letter + '</span>'
            + '    <div class="team-meta">'
            + '      <strong>' + teamMeta.letter + '队</strong>'
            + '      <span>' + metaLine + '</span>'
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
                scales: {
                    r: {
                        angleLines: { display: true, color: 'rgba(0, 0, 0, 0.08)' },
                        suggestedMin: 0,
                        suggestedMax: 100,
                        ticks: { stepSize: 20, display: false },
                        grid: { color: 'rgba(0, 0, 0, 0.08)' },
                        pointLabels: { font: { size: 12, weight: '500' } }
                    }
                },
                plugins: {
                    legend: {
                        display: true,
                        position: 'bottom',
                        labels: { boxWidth: 12, boxHeight: 12, usePointStyle: true }
                    }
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
