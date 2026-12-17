let allPlayers = [];
let sortBy = 'total'; // 默认按总能力值
let isAscending = false; // 默认降序

// 六个能力项，顺序和雷达图的轴一致
const ABILITY_FIELDS = [
    { key: 'offense', label: '进攻' },
    { key: 'defense', label: '防守' },
    { key: 'stamina', label: '体能' },
    { key: 'awareness', label: '意识' },
    { key: 'toughness', label: '韧性' },
    { key: 'consistency', label: '稳定性' }
];
let dbReady = false;       // 配了数据库才有编辑功能
let editingPlayer = null;  // 当前编辑的球员
let pendingPhoto = null;   // 待上传的新头像 { blob, url }
let saving = false;

// 位置选项：括号里是分组用的大类（C 中锋 / F 锋线 / G 后卫）
const POSITION_OPTIONS = [
    { key: 'PG', label: 'PG · 控卫' },
    { key: 'SG', label: 'SG · 分卫' },
    { key: 'SF', label: 'SF · 小前' },
    { key: 'PF', label: 'PF · 大前' },
    { key: 'C', label: 'C · 中锋' }
];

// 头像地址：数据库里可能是仓库里的文件名，也可能是 Storage 的完整网址
function photoSrc(photo) {
    const text = photo == null ? '' : String(photo).trim();
    if (!text || text === 'null') return '';
    if (/^(https?:)?\/\//i.test(text) || /^data:/i.test(text)) return text;
    return 'photo/' + text;
}
window.tbaPhotoSrc = photoSrc;

// 球员的唯一标识：数据库里用 id（姓名可能重名）；没配库时退回用姓名
function pid(player) {
    if (!player) return '';
    return String(player.id != null ? player.id : player.name);
}
window.tbaPid = pid;

// 只有管理员（JWT 里带 tba_role=admin 的账号）能新增和删除
function isAdmin() {
    return !!(window.TbaDb && window.TbaDb.isAdmin && window.TbaDb.isAdmin());
}

// 当前登录账号的邮箱（= 登录名 + @tba.local），没登录是空串
function myEmail() {
    return (window.TbaDb && window.TbaDb.myEmail) ? window.TbaDb.myEmail() : '';
}

function loggedIn() {
    return !!(window.TbaDb && window.TbaDb.session && window.TbaDb.session());
}

// 这张卡归谁：登录账号的邮箱等于卡片 owner_email 才能改；管理员不受限
function canEdit(player) {
    if (!player) return false;
    if (isAdmin()) return true;
    const mine = myEmail();
    if (!mine) return false;
    return String(player.owner_email || '').toLowerCase() === mine;
}

// 状态行里显示登录名（邮箱去掉 @tba.local）
function myName() {
    const mine = myEmail();
    return mine ? mine.split('@')[0] : '';
}

document.addEventListener('DOMContentLoaded', function() {
    // 初始化排序控件状态，与默认排序保持一致
    document.getElementById('sortBy').value = sortBy;
    document.getElementById('sortDirection').textContent = isAscending ? '↑' : '↓';

    // 设置事件监听器
    document.getElementById('sortBy').addEventListener('change', function(e) {
        sortBy = e.target.value;
        renderPlayers(sortPlayers(filterPlayers(document.getElementById('searchInput').value)));
    });

    document.getElementById('sortDirection').addEventListener('click', function() {
        isAscending = !isAscending;
        this.textContent = isAscending ? '↑' : '↓';
        renderPlayers(sortPlayers(filterPlayers(document.getElementById('searchInput').value)));
    });

    document.getElementById('searchInput').addEventListener('input', function(e) {
        renderPlayers(sortPlayers(filterPlayers(e.target.value)));
    });

    const addBtn = document.getElementById('btnAddPlayer');
    if (addBtn) addBtn.addEventListener('click', requestCreate);

    // 初始化加载数据
    fetchPlayers();
});

function fetchPlayers() {
    const loadingElement = document.querySelector('.loading');
    const useLocal = function () {
        return fetch('data/data.json')
            .then(response => response.json())
            .then(data => boot(data));
    };

    dbReady = !!(window.TbaDb && window.TbaDb.ready());

    syncAdminUi();

    if (!dbReady) {
        useLocal().catch(error => showError('请求失败: ' + error.message));
        return;
    }

    // 配了数据库：优先读库，库挂了或还是空表就退回本地 JSON，页面不至于白屏
    window.TbaDb.fetchPlayers()
        .then(function (rows) {
            if (!rows || !rows.length) throw new Error('数据库里还没有球员数据');
            boot(rows);
            syncDbState();
        })
        .catch(function (error) {
            console.warn('读取数据库失败，改用本地 data.json：', error.message);
            useLocal().then(syncDbState).catch(function () {
                showError('请求失败: ' + error.message);
            });
        });
}

function boot(players) {
    allPlayers = players;
    const loadingElement = document.querySelector('.loading');
    if (loadingElement) loadingElement.remove();
    // 首屏也走排序，默认按总能力值降序
    renderPlayers(sortPlayers(allPlayers));
}

function renderPlayers(players) {
    const container = document.getElementById('playerList');
    container.innerHTML = '';

    if (!players.length) {
        container.innerHTML = '<div class="empty-tip">没有找到匹配的球员，试试汉字或拼音（如 lb、libo）</div>';
        return;
    }

    players.forEach(player => {
        const card = document.createElement('div');
        const mine = dbReady && canEdit(player) && !isAdmin();
        card.className = mine ? 'player-card is-mine' : 'player-card';

        // 计算总能力值
        const total = (player.offense || 0) +
                      (player.defense || 0) +
                      (player.stamina || 0) +
                      (player.awareness || 0) +
                      (player.toughness || 0) +
                      (player.consistency || 0);

        let tier = 'green';
        if (total >= 580) tier = 'orange';
        else if (total >= 500) tier = 'purple';
        else if (total >= 400) tier = 'blue';

        card.dataset.tier = tier; // 添加等级属性
        card.dataset.name = player.name; // 分组功能用：记录球员标识
        card.dataset.pid = pid(player);  // 真正的标识：重名的人也不会混

        if (window.tbaGrouping && window.tbaGrouping.isSelected(pid(player))) {
            card.classList.add('selected'); // 排序/搜索后保持选中态
        }

        const chartId = `chart-${pid(player).replace(/[^a-zA-Z0-9_-]/g, '')}`;

        card.innerHTML = `
            ${dbReady && canEdit(player) ? `<button type="button" class="card-edit" title="编辑这张卡" aria-label="编辑这张卡">
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.6 1.6a1.5 1.5 0 0 1 2.1 2.1l-.8.8-2.1-2.1.8-.8ZM9.7 3.5l2.1 2.1-6.4 6.4-2.8.7.7-2.8 6.4-6.4Z"/></svg>
            </button>` : ''}
            <div class="player-header">
                <div class="player-info">
                    <h3>${player.name}<span> ${player.number != null ? player.number : ''}</span></h3>
                    <p><strong>位置:</strong> ${player.position || '—'}</p>
                    <p><strong>身高:</strong> ${player.height != null ? player.height + 'cm' : ''}</p>
                    <p><strong>体重:</strong> ${player.weight != null ? player.weight + 'kg' : ''}</p>
                </div>
                <div class="player-photo">
                    ${photoSrc(player.photo)
                        ? `<img src="${photoSrc(player.photo)}" alt="${player.name}" loading="lazy">`
                        : '<span class="photo-empty">无照片</span>'}
                </div>
            </div>
            <div class="radar-chart-container">
                <canvas class="radar-chart" id="${chartId}"></canvas>
            </div>
        `;

        // 编辑按钮自己拦冒泡：在分组选人状态下点铅笔不会顺带勾选这张卡
        const editBtn = card.querySelector('.card-edit');
        if (editBtn) {
            editBtn.addEventListener('click', function (event) {
                event.stopPropagation();
                event.preventDefault();
                requestEdit(player);
            });
        }

        container.appendChild(card);

        setTimeout(() => {
            renderRadarChart(
                chartId,
                ['进攻', '防守', '体能', '意识', '韧性', '稳定性'],
                [
                    player.offense || 0,
                    player.defense || 0,
                    player.stamina || 0,
                    player.awareness || 0,
                    player.toughness || 0,
                    player.consistency || 0
                ],
                tier
            );
        }, 0);
    });
}

function filterPlayers(keyword) {
    const query = (keyword || '').trim();

    if (!query) return sortPlayers(allPlayers);

    const matched = [];
    const fuzzyMatched = [];

    allPlayers.forEach(player => {
        // 1/2 = 汉字或拼音精确命中，3 = 逐字前缀兜底
        const tier = window.TbaPinyin
            ? window.TbaPinyin.matchTier(player.name, query)
            : (player.name.toLowerCase().includes(query.toLowerCase()) ? 1 : 0);

        if (tier === 1 || tier === 2) matched.push(player);
        else if (tier === 3) fuzzyMatched.push(player);
    });

    // 有精确结果时不再混入模糊结果
    return sortPlayers(matched.length ? matched : fuzzyMatched);
}

function renderRadarChart(canvasId, labels, data, tier) {
    const ctx = document.getElementById(canvasId);
    if (!ctx) return;

    // 重复渲染时先销毁旧实例，避免 "Canvas is already in use"
    const existingChart = typeof Chart.getChart === 'function' ? Chart.getChart(ctx) : null;
    if (existingChart) existingChart.destroy();

    // 根据球员等级设置颜色
    const tierColors = {
        'orange': '#ff6b35',
        'purple': '#9d4edd',
        'blue': '#4361ee',
        'green': '#2a9d8f'
    };

    const primaryColor = tierColors[tier] || '#9b59b6';
    const backgroundColor = `${primaryColor}33`; // 添加透明度

    new Chart(ctx.getContext('2d'), {
        type: 'radar',
        data: {
            labels: labels,
            datasets: [{
                label: '能力值',
                data: data,
                backgroundColor: backgroundColor,
                borderColor: primaryColor,
                borderWidth: 2,
                pointBackgroundColor: primaryColor,
                pointRadius: 4,
                pointHoverRadius: 6
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                r: {
                    angleLines: {
                        display: true,
                        color: 'rgba(0, 0, 0, 0.1)'
                    },
                    suggestedMin: 0,
                    suggestedMax: 100,
                    ticks: {
                        stepSize: 20,
                        display: false
                    },
                    grid: {
                        color: 'rgba(0, 0, 0, 0.1)'
                    },
                    pointLabels: {
                        font: {
                            size: 12,
                            weight: '500'
                        }
                    }
                }
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            return `${context.dataset.label}: ${context.raw}`;
                        }
                    }
                }
            }
        }
    });
}

// ==================== 能力值编辑（写数据库） ====================

function totalOf(player) {
    return ABILITY_FIELDS.reduce(function (sum, field) {
        return sum + (Number(player[field.key]) || 0);
    }, 0);
}

// 点铅笔：没登录先弹登录，登录了并且这张卡归自己才开编辑
function requestEdit(player) {
    if (!loggedIn()) {
        openLogin(function () {
            if (canEdit(player)) openEditor(player);
            else toast('这张卡不在你名下，改不了', 'error');
        });
        return;
    }
    if (!canEdit(player)) {
        toast('这张卡不在你名下，改不了', 'error');
        return;
    }
    openEditor(player);
}

// 点「新增球员」：管理员才行，没登录先弹登录
function requestCreate() {
    if (!isAdmin()) {
        openLogin(function () {
            if (isAdmin()) openEditor(null);
            else toast('这个账号没有新增/删除权限', 'error');
        });
        return;
    }
    openEditor(null);
}

function openEditor(player) {
    const isCreate = !player;
    editingPlayer = isCreate ? null : player;
    pendingPhoto = null;

    const data = isCreate
        ? { name: '', number: null, position: '', height: null, weight: null, photo: null }
        : player;

    const mask = document.createElement('div');
    mask.className = 'edit-mask';

    const rows = ABILITY_FIELDS.map(function (field) {
        const value = Number(data[field.key]) || 0;
        return `
            <label class="edit-row">
                <span class="edit-name">${field.label}</span>
                <input type="range" min="0" max="100" step="1" value="${value}" data-field="${field.key}">
                <input type="number" min="0" max="100" step="1" value="${value}" class="edit-num" data-field="${field.key}">
            </label>`;
    }).join('');

    const currentPosition = String(data.position || '').toUpperCase();
    const positionOptions = POSITION_OPTIONS.map(function (option) {
        return `<option value="${option.key}"${currentPosition === option.key ? ' selected' : ''}>${option.label}</option>`;
    }).join('');

    const avatar = photoSrc(data.photo);

    mask.innerHTML = `
        <div class="edit-backdrop" data-act="cancel"></div>
        <div class="edit-panel" role="dialog" aria-modal="true" aria-label="${isCreate ? '新增球员' : '编辑球员'}">
            <div class="edit-head">
                <h3>${isCreate ? '新增球员' : '编辑球员'}</h3>
                <span class="edit-sub">${isCreate
                    ? '姓名必填，其余可以先空着'
                    : `${data.name}${data.number != null ? ' · ' + data.number + ' 号' : ''} · ${data.position || '位置未知'}`}</span>
            </div>
            <div class="edit-photo-row">
                <div class="edit-avatar">${avatar ? `<img src="${avatar}" alt="头像">` : '<span>无照片</span>'}</div>
                <div class="edit-photo-side">
                    <button type="button" class="btn btn-ghost edit-photo-btn" data-act="photo">选择图片</button>
                    <input type="file" accept="image/*" class="edit-file" hidden>
                    <p class="edit-photo-tip">选完自动压到 480px 再上传，一张约 40–80KB</p>
                </div>
            </div>
            <div class="edit-fields">
                <label class="edit-field">
                    <span>姓名</span>
                    <input type="text" class="edit-text" data-key="name" value="${esc(data.name)}" placeholder="必填" autocomplete="off">
                </label>
                <label class="edit-field">
                    <span>号码</span>
                    <input type="number" class="edit-text" data-key="number" min="0" max="99" value="${data.number != null ? data.number : ''}" placeholder="—">
                </label>
                <label class="edit-field">
                    <span>位置</span>
                    <select class="edit-text" data-key="position">
                        <option value=""${currentPosition ? '' : ' selected'}>未填</option>
                        ${positionOptions}
                    </select>
                </label>
                <label class="edit-field">
                    <span>身高 cm</span>
                    <input type="number" class="edit-text" data-key="height" min="120" max="250" value="${data.height != null ? data.height : ''}" placeholder="—">
                </label>
                <label class="edit-field">
                    <span>体重 kg</span>
                    <input type="number" class="edit-text" data-key="weight" min="30" max="200" value="${data.weight != null ? data.weight : ''}" placeholder="—">
                </label>
            </div>
            <div class="edit-section">能力值</div>
            <div class="edit-rows">${rows}</div>
            <div class="edit-foot">
                <span class="edit-total">总能力 <b>0</b></span>
                <div class="edit-btns">
                    <button type="button" class="btn btn-ghost" data-act="cancel">取消</button>
                    <button type="button" class="btn btn-primary" data-act="save">保存</button>
                </div>
            </div>
            <p class="edit-tip">保存会直接写进数据库，所有人刷新后都能看到。</p>
            ${isCreate || !isAdmin() ? '' : '<button type="button" class="edit-danger" data-act="delete">删除这名球员</button>'}
        </div>`;

    document.body.appendChild(mask);
    document.body.classList.add('is-locked');

    const ranges = mask.querySelectorAll('input[type="range"]');
    const numbers = mask.querySelectorAll('.edit-num');
    const totalEl = mask.querySelector('.edit-total b');

    const refreshTotal = function () {
        let sum = 0;
        numbers.forEach(function (input) { sum += Number(input.value) || 0; });
        totalEl.textContent = sum;
    };

    ranges.forEach(function (range) {
        range.addEventListener('input', function () {
            const twin = mask.querySelector('.edit-num[data-field="' + range.dataset.field + '"]');
            if (twin) twin.value = range.value;
            refreshTotal();
        });
    });

    numbers.forEach(function (input) {
        const sync = function () {
            const value = clampAbility(input.value);
            input.value = value;
            const twin = mask.querySelector('input[type="range"][data-field="' + input.dataset.field + '"]');
            if (twin) twin.value = value;
            refreshTotal();
        };
        input.addEventListener('input', sync);
        input.addEventListener('blur', sync);
    });

    refreshTotal();

    mask.addEventListener('click', function (event) {
        const action = event.target.closest('[data-act]');
        if (!action) return;
        const act = action.dataset.act;
        if (act === 'cancel') closeEditor();
        if (act === 'save') saveEdit(mask, action);
        if (act === 'delete') deleteEditing(action);
        if (act === 'photo') {
            const picker = mask.querySelector('.edit-file');
            if (picker) picker.click();
        }
    });

    // 选图 → 本地压缩 → 只留 blob，点保存时才上传
    const picker = mask.querySelector('.edit-file');
    if (picker) {
        picker.addEventListener('change', function () {
            handlePhotoFile(picker.files && picker.files[0]);
            picker.value = '';
        });
    }

    mask.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') closeEditor();
        if (event.key === 'Enter' && event.target.tagName === 'INPUT' && event.target.type !== 'file') {
            event.preventDefault();
            saveEdit(mask, mask.querySelector('[data-act="save"]'));
        }
    });

    const first = isCreate ? mask.querySelector('[data-key="name"]') : mask.querySelector('.edit-num');
    if (first) first.focus();
}

function closeEditor() {
    const mask = document.querySelector('.edit-mask');
    if (mask) mask.remove();
    document.body.classList.remove('is-locked');
    editingPlayer = null;
}

function clampAbility(raw) {
    const value = Math.round(Number(raw));
    if (!isFinite(value)) return 0;
    return Math.min(100, Math.max(0, value));
}

function esc(text) {
    return String(text == null ? '' : text).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
}

// 把弹窗里的输入读成一条记录；空着的数字字段存 null，不是 0
function editorValues(mask) {
    const read = function (key) {
        const node = mask.querySelector('[data-key="' + key + '"]');
        return node ? String(node.value || '').trim() : '';
    };
    const toInt = function (raw) {
        const text = String(raw || '').trim();
        if (!text) return null;
        const value = Math.round(Number(text));
        return isFinite(value) ? value : null;
    };
    const values = {
        name: read('name'),
        number: toInt(read('number')),
        position: read('position').toUpperCase(),
        height: toInt(read('height')),
        weight: toInt(read('weight'))
    };
    mask.querySelectorAll('.edit-num').forEach(function (input) {
        values[input.dataset.field] = clampAbility(input.value);
    });
    return values;
}

function validateValues(values, isCreate) {
    if (!values.name) return '姓名不能为空';
    if (values.number !== null && (values.number < 0 || values.number > 99)) return '号码填 0–99，或者留空';
    if (values.height !== null && (values.height < 120 || values.height > 250)) return '身高填 120–250 之间，或者留空';
    if (values.weight !== null && (values.weight < 30 || values.weight > 200)) return '体重填 30–200 之间，或者留空';
    return '';
}

// 本地压缩：长边 480、JPEG 0.82，一张四五十 KB，省 Storage 和流量
function handlePhotoFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) {
        toast('只能选图片文件', 'error');
        return;
    }
    if (file.size > 8 * 1024 * 1024) {
        toast('这张图超过 8MB 了，换一张小点的', 'error');
        return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = function () {
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(objectUrl);

        canvas.toBlob(function (blob) {
            if (!blob) {
                toast('这张图处理不了，换一张试试', 'error');
                return;
            }
            pendingPhoto = { blob: blob, url: URL.createObjectURL(blob) };
            const avatar = document.querySelector('.edit-mask .edit-avatar');
            if (avatar) avatar.innerHTML = '<img src="' + pendingPhoto.url + '" alt="新头像">';
            const tip = document.querySelector('.edit-mask .edit-photo-tip');
            if (tip) tip.textContent = '已选新图 · ' + Math.round(blob.size / 1024) + 'KB，点保存就上传';
        }, 'image/jpeg', 0.82);
    };

    img.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        toast('这张图打不开，换一张试试', 'error');
    };

    img.src = objectUrl;
}

function authFailed() {
    if (window.TbaDb) window.TbaDb.logout();
    syncDbState();
    toast('登录已失效，请重新登录后再改', 'error');
}

async function saveEdit(mask, button) {
    if (saving) return;

    const isCreate = !editingPlayer;
    const values = editorValues(mask);
    const problem = validateValues(values, isCreate);
    if (problem) {
        toast(problem, 'error');
        return;
    }

    const oldText = button.textContent;
    saving = true;
    button.disabled = true;
    button.textContent = pendingPhoto ? '上传头像…' : '保存中…';

    try {
        let photoUrl = null;
        if (pendingPhoto) {
            photoUrl = await window.TbaDb.uploadPhoto(pendingPhoto.blob, 'jpg');
            button.textContent = '保存中…';
        }

        const patch = Object.assign({}, values);
        if (photoUrl) patch.photo = photoUrl;

        if (isCreate) {
            const inserted = await window.TbaDb.insertPlayer(patch);
            const row = Object.assign({}, patch, inserted && inserted.name ? inserted : {});
            allPlayers.push(row);
            closeEditor();
            refreshList();
            toast('已新增 ' + row.name);
        } else {
            const targetId = editingPlayer.id;
            const oldName = editingPlayer.name;
            const oldPhoto = editingPlayer.photo;
            await window.TbaDb.updatePlayer(targetId, patch);
            Object.assign(editingPlayer, patch);
            closeEditor();
            refreshList();
            toast('已保存 ' + (values.name || oldName));
            // 换了头像就把旧图删掉，别让没用的文件一直占着存储
            if (photoUrl && oldPhoto && oldPhoto !== photoUrl) window.TbaDb.deletePhoto(oldPhoto);
        }
    } catch (error) {
        button.disabled = false;
        button.textContent = oldText;
        if (error.status === 401 || error.status === 403) {
            authFailed();
        } else {
            toast('保存失败：' + error.message, 'error');
        }
    } finally {
        saving = false;
    }
}

async function deleteEditing(button) {
    if (saving || !editingPlayer) return;
    if (!isAdmin()) {
        toast('这个账号没有删除权限', 'error');
        return;
    }

    const targetId = editingPlayer.id;
    const name = editingPlayer.name;
    const photo = editingPlayer.photo;

    // 两步确认：第一下只是把按钮变成红色警告，4 秒内再点才真删
    if (button.dataset.confirm !== 'yes') {
        button.dataset.confirm = 'yes';
        button.textContent = '再点一次，确认删除';
        button.classList.add('is-confirming');
        clearTimeout(button._resetTimer);
        button._resetTimer = setTimeout(function () {
            button.dataset.confirm = '';
            button.textContent = '删除这名球员';
            button.classList.remove('is-confirming');
        }, 4000);
        return;
    }

    const oldText = button.textContent;
    saving = true;
    button.disabled = true;
    button.textContent = '删除中…';

    try {
        await window.TbaDb.deletePlayer(targetId);
        allPlayers = allPlayers.filter(function (player) { return String(player.id) !== String(targetId); });
        closeEditor();
        if (window.tbaGrouping && window.tbaGrouping.forget) window.tbaGrouping.forget(String(targetId));
        refreshList();
        toast('已删除 ' + name);
        if (photo) window.TbaDb.deletePhoto(photo);
    } catch (error) {
        button.disabled = false;
        button.textContent = oldText;
        if (error.status === 401 || error.status === 403) authFailed();
        else toast('删除失败：' + error.message, 'error');
    } finally {
        saving = false;
    }
}

function refreshList() {
    const keyword = document.getElementById('searchInput').value;
    renderPlayers(sortPlayers(filterPlayers(keyword)));
}

// 登录/退出后重新拉一次：owner_email 只有登录态才读得到，卡片上的铅笔要靠它
async function reloadPlayers() {
    if (!dbReady) return;
    try {
        const rows = await window.TbaDb.fetchPlayers();
        if (rows && rows.length) {
            allPlayers = rows;
            refreshList();
        }
    } catch (error) {
        // 拉不到就维持现状，不要让页面闪成空的
    }
}

// 「新增球员」按钮只给管理员看；删除按钮在弹窗里同样只给管理员
function syncAdminUi() {
    const addBtn = document.getElementById('btnAddPlayer');
    if (addBtn) addBtn.hidden = !(dbReady && isAdmin());
}

// 头部那行状态：数据库是否连上、当前有没有登录编辑账号
function syncDbState() {
    const box = document.getElementById('dbState');
    if (!box) return;

    if (!dbReady) {
        box.hidden = true;
        return;
    }

    box.hidden = false;
    const session = window.TbaDb.session();
    if (session) {
        box.innerHTML = '<span class="db-dot is-on"></span>'
            + (isAdmin()
                ? '管理员 ' + esc(myName()) + ' 已登录，可以新增/删除、改任何一张卡'
                : esc(myName()) + ' 已登录，只能改自己那张卡')
            + '<button type="button" class="db-link" data-db="password">改密码</button>'
            + '<button type="button" class="db-link" data-db="logout">退出</button>';
    } else {
        box.innerHTML = '<span class="db-dot"></span>用姓名拼音登录，只能改自己那张卡'
            + '<button type="button" class="db-link" data-db="login">登录</button>';
    }

    box.onclick = function (event) {
        const button = event.target.closest('[data-db]');
        if (!button) return;
        if (button.dataset.db === 'logout') {
            window.TbaDb.logout();
            syncDbState();
            syncAdminUi();
            refreshList();
            reloadPlayers();
            toast('已退出');
        } else if (button.dataset.db === 'password') {
            openPassword();
        } else {
            openLogin(null);
        }
    };
}

function openLogin(afterLogin) {
    const mask = document.createElement('div');
    mask.className = 'edit-mask';
    const saved = (window.TBA_DB && window.TBA_DB.editEmail) || '';

    mask.innerHTML = `
        <div class="edit-backdrop" data-act="cancel"></div>
        <div class="edit-panel is-narrow" role="dialog" aria-modal="true" aria-label="登录">
            <div class="edit-head">
                <h3>登录</h3>
                <span class="edit-sub">用姓名拼音登录</span>
            </div>
            <div class="login-rows">
                <label class="login-row"><span>用户名</span><input type="text" id="loginEmail" value="${esc(saved)}" placeholder="例如 nange" autocomplete="username" autocapitalize="off" spellcheck="false"></label>
                <label class="login-row"><span>密码</span><input type="password" id="loginPass" autocomplete="current-password"></label>
            </div>
            <div class="edit-foot is-center">
                <div class="edit-btns">
                    <button type="button" class="btn btn-ghost" data-act="cancel">取消</button>
                    <button type="button" class="btn btn-primary" data-act="login">登录</button>
                </div>
            </div>
            <p class="edit-tip"></p>
        </div>`;

    document.body.appendChild(mask);
    document.body.classList.add('is-locked');

    const fail = function (message) {
        const tip = mask.querySelector('.edit-tip');
        tip.textContent = message;
        tip.classList.add('is-error');
    };

    const submit = async function () {
        const raw = mask.querySelector('#loginEmail').value.trim();
        // 只输入拼音时自动补后缀；将来要换成真邮箱直接输完整地址也能用
        const mail = raw.indexOf('@') >= 0 ? raw : raw + '@tba.local';
        const pass = mask.querySelector('#loginPass').value;
        if (!raw || !pass) {
            fail('用户名和密码都要填');
            return;
        }
        const button = mask.querySelector('[data-act="login"]');
        button.disabled = true;
        button.textContent = '登录中…';
        try {
            await window.TbaDb.login(mail, pass);
            mask.remove();
            document.body.classList.remove('is-locked');
            syncDbState();
            syncAdminUi();
            refreshList();
            await reloadPlayers();
            toast(isAdmin() ? '登录成功，管理员权限已生效' : '登录成功，只能改自己那张卡');
            if (typeof afterLogin === 'function') afterLogin();
        } catch (error) {
            button.disabled = false;
            button.textContent = '登录';
            fail(error.message === 'Invalid login credentials'
                ? '用户名或密码不对'
                : '登录失败：' + error.message);
        }
    };

    mask.addEventListener('click', function (event) {
        const action = event.target.closest('[data-act]');
        if (!action) return;
        if (action.dataset.act === 'cancel') {
            mask.remove();
            document.body.classList.remove('is-locked');
        }
        if (action.dataset.act === 'login') submit();
    });

    mask.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
            event.preventDefault();
            submit();
        }
        if (event.key === 'Escape') {
            mask.remove();
            document.body.classList.remove('is-locked');
        }
    });

    const passInput = mask.querySelector('#loginPass');
    if (passInput) passInput.focus();
}

// 改自己的密码：只要登录着就能改，不需要旧密码，也不需要邮箱验证
function openPassword() {
    if (!loggedIn()) {
        openLogin(null);
        return;
    }

    const mask = document.createElement('div');
    mask.className = 'edit-mask';
    mask.innerHTML = `
        <div class="edit-backdrop" data-act="cancel"></div>
        <div class="edit-panel is-narrow" role="dialog" aria-modal="true" aria-label="修改密码">
            <div class="edit-head">
                <h3>修改密码</h3>
                <span class="edit-sub">${esc(myName())}</span>
            </div>
            <div class="login-rows">
                <label class="login-row"><span>新密码</span><input type="password" id="newPass" autocomplete="new-password"></label>
                <label class="login-row"><span>再输一次</span><input type="password" id="newPass2" autocomplete="new-password"></label>
            </div>
            <div class="edit-foot is-center">
                <div class="edit-btns">
                    <button type="button" class="btn btn-ghost" data-act="cancel">取消</button>
                    <button type="button" class="btn btn-primary" data-act="savepass">保存</button>
                </div>
            </div>
            <p class="edit-tip">至少 6 位。改完不退登录，下次用新密码进。</p>
        </div>`;

    document.body.appendChild(mask);
    document.body.classList.add('is-locked');

    const tip = mask.querySelector('.edit-tip');
    const fail = function (message) {
        tip.textContent = message;
        tip.classList.add('is-error');
    };

    const submit = async function () {
        const a = mask.querySelector('#newPass').value;
        const b = mask.querySelector('#newPass2').value;
        if (a.length < 6) return fail('密码至少 6 位');
        if (a !== b) return fail('两次输的不一样');

        const button = mask.querySelector('[data-act="savepass"]');
        button.disabled = true;
        button.textContent = '保存中…';
        try {
            await window.TbaDb.updatePassword(a);
            mask.remove();
            document.body.classList.remove('is-locked');
            toast('密码已修改，下次用新密码登录');
        } catch (error) {
            button.disabled = false;
            button.textContent = '保存';
            if (error.status === 401) {
                mask.remove();
                document.body.classList.remove('is-locked');
                authFailed();
            } else {
                fail('改密码失败：' + error.message);
            }
        }
    };

    mask.addEventListener('click', function (event) {
        const action = event.target.closest('[data-act]');
        if (!action) return;
        if (action.dataset.act === 'cancel') {
            mask.remove();
            document.body.classList.remove('is-locked');
        }
        if (action.dataset.act === 'savepass') submit();
    });

    mask.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
            event.preventDefault();
            submit();
        }
        if (event.key === 'Escape') {
            mask.remove();
            document.body.classList.remove('is-locked');
        }
    });

    const first = mask.querySelector('#newPass');
    if (first) first.focus();
}

function toast(message, type) {
    let box = document.querySelector('.tba-toast');
    if (!box) {
        box = document.createElement('div');
        box.className = 'tba-toast';
        document.body.appendChild(box);
    }
    box.textContent = message;
    box.classList.toggle('is-error', type === 'error');
    box.classList.add('is-show');
    clearTimeout(box._timer);
    box._timer = setTimeout(function () {
        box.classList.remove('is-show');
    }, 2600);
}

function getPositionColor(position) {
    const positionColors = {
        '控卫': '#e74c3c',
        '分卫': '#3498db',
        '小前': '#2ecc71',
        '大前': '#f39c12',
        '中锋': '#9b59b6'
    };

    return positionColors[position] || positionColors['中锋'];
}

function showError(message) {
    const container = document.getElementById('playerList');
    if (container) {
        container.innerHTML = `
            <div class="error-message" style="
                grid-column: 1/-1;
                text-align: center;
                padding: 30px;
                background: #fff;
                border-radius: 8px;
                box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                color: #e74c3c;
            ">
                <h3>数据加载失败</h3>
                <p>${message}</p>
                <button onclick="window.location.reload()" style="
                    margin-top: 15px;
                    padding: 8px 20px;
                    background: #e74c3c;
                    color: white;
                    border: none;
                    border-radius: 4px;
                    cursor: pointer;
                ">重新加载</button>
            </div>
        `;
    }
}

// 新增排序函数
function sortPlayers(players) {
    return [...players].sort((a, b) => {
        let valueA, valueB;
        let compareResult;

        switch (sortBy) {
            case 'number':
                valueA = a.number;
                valueB = b.number;
                break;
            case 'total':
                valueA = (a.offense || 0) + (a.defense || 0) +
                        (a.stamina || 0) + (a.awareness || 0) +
                        (a.toughness || 0) + (a.consistency || 0);
                valueB = (b.offense || 0) + (b.defense || 0) +
                        (b.stamina || 0) + (b.awareness || 0) +
                        (b.toughness || 0) + (b.consistency || 0);
                break;
            default:
                // 使用 localeCompare 进行中文拼音排序
                compareResult = a.name.localeCompare(b.name, 'zh-CN');
                // 统一处理排序方向
                return isAscending ? compareResult : -compareResult;
        }

        // 处理数字和总分的排序
        if (typeof valueA === 'number' && typeof valueB === 'number') {
            return isAscending ? valueA - valueB : valueB - valueA;
        }

        // 处理字符串排序（非中文）
        const strA = String(valueA).toLowerCase();
        const strB = String(valueB).toLowerCase();
        if (strA < strB) return isAscending ? -1 : 1;
        if (strA > strB) return isAscending ? 1 : -1;
        return 0;
    });
}
