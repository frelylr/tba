/**
 * 极简 Supabase 客户端（只用 REST，不引 SDK，静态站点直接可用）
 *
 * - 读数据：anon key 就够（表上是 select 策略，所有人可读）
 * - 写数据：需要署名编辑账号登录拿到的 access_token（表上 update 策略只给 authenticated）
 * - 登录态存在 localStorage，token 过期会自动用 refresh_token 续
 */
(function (global) {
    'use strict';

    var SESSION_KEY = 'tba:dbSession';
    var FIELDS = 'id,name,number,position,height,weight,photo,offense,defense,stamina,awareness,toughness,consistency';
    // owner_email（这张卡归谁）只给登录用户看：匿名访客读不到别人的登录名
    var FIELDS_PRIVATE = FIELDS + ',owner_email';

    function cfg() {
        return global.TBA_DB || {};
    }

    function ready() {
        var c = cfg();
        return !!(c.url && c.anonKey);
    }

    function base() {
        return String(cfg().url || '').replace(/\/+$/, '');
    }

    function table() {
        return cfg().table || 'players';
    }

    function readSession() {
        try {
            return JSON.parse(global.localStorage.getItem(SESSION_KEY) || 'null');
        } catch (e) {
            return null;
        }
    }

    function writeSession(session) {
        if (!session) global.localStorage.removeItem(SESSION_KEY);
        else global.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }

    async function request(path, options) {
        options = options || {};
        var headers = { apikey: cfg().anonKey };
        // 有用户 token 才带 Authorization：新项目发的是 sb_publishable_ 开头的 key，
        // 它不是 JWT，塞进 Bearer 会被拒，所以没登录时只靠 apikey 头
        if (options.token) headers.Authorization = 'Bearer ' + options.token;
        if (options.body) headers['Content-Type'] = 'application/json';
        if (options.prefer) headers.Prefer = options.prefer;

        var res = await fetch(base() + path, {
            method: options.method || 'GET',
            headers: headers,
            body: options.body ? JSON.stringify(options.body) : undefined
        });

        var text = await res.text();
        var data = null;
        try {
            data = text ? JSON.parse(text) : null;
        } catch (e) {
            data = text;
        }

        if (!res.ok) {
            var message = (data && (data.message || data.error_description || data.msg || data.hint))
                || ('HTTP ' + res.status);
            var error = new Error(message);
            error.status = res.status;
            throw error;
        }
        return data;
    }

    function toSession(payload) {
        var ttl = (payload.expires_in || 3600) * 1000;
        return {
            accessToken: payload.access_token,
            refreshToken: payload.refresh_token,
            expiresAt: Date.now() + ttl,
            email: payload.user ? payload.user.email : ''
        };
    }

    async function login(email, password) {
        var payload = await request('/auth/v1/token?grant_type=password', {
            method: 'POST',
            body: { email: email, password: password }
        });
        var session = toSession(payload);
        writeSession(session);
        return session;
    }

    function logout() {
        writeSession(null);
    }

    function session() {
        return readSession();
    }

    // 拿一个还能用的 token：快过期就先续期，续不了返回 null（等于未登录）
    async function ensureToken() {
        var current = readSession();
        if (!current) return null;
        if (current.expiresAt && current.expiresAt - 60000 > Date.now()) return current.accessToken;
        if (!current.refreshToken) {
            writeSession(null);
            return null;
        }
        try {
            var payload = await request('/auth/v1/token?grant_type=refresh_token', {
                method: 'POST',
                body: { refresh_token: current.refreshToken }
            });
            var renewed = toSession(payload);
            writeSession(renewed);
            return renewed.accessToken;
        } catch (e) {
            writeSession(null);
            return null;
        }
    }

    async function fetchPlayers() {
        var token = await ensureToken();
        var columns = token ? FIELDS_PRIVATE : FIELDS;
        var rows = await request('/rest/v1/' + table() + '?select=' + columns + '&order=name.asc',
            token ? { token: token } : {});
        return Array.isArray(rows) ? rows : [];
    }

    async function updatePlayer(id, patch) {
        var token = await ensureToken();
        if (!token) {
            var notLogged = new Error('还没登录编辑账号');
            notLogged.status = 401;
            throw notLogged;
        }
        var rows = await request('/rest/v1/' + table() + '?id=eq.' + encodeURIComponent(id), {
            method: 'PATCH',
            token: token,
            prefer: 'return=representation',
            body: patch
        });
        return Array.isArray(rows) ? rows[0] : rows;
    }

    // 新增球员：id 由数据库生成，姓名允许重复
    async function insertPlayer(row) {
        var token = await ensureToken();
        if (!token) {
            var notLogged = new Error('还没登录编辑账号');
            notLogged.status = 401;
            throw notLogged;
        }
        var rows = await request('/rest/v1/' + table(), {
            method: 'POST',
            token: token,
            prefer: 'return=representation',
            body: row
        });
        return Array.isArray(rows) ? rows[0] : rows;
    }

    async function deletePlayer(id) {
        var token = await ensureToken();
        if (!token) {
            var notLogged = new Error('还没登录编辑账号');
            notLogged.status = 401;
            throw notLogged;
        }
        await request('/rest/v1/' + table() + '?id=eq.' + encodeURIComponent(id), {
            method: 'DELETE',
            token: token
        });
        return true;
    }

    function bucket() {
        return cfg().photoBucket || 'photos';
    }

    // 从登录 token 里读角色。Supabase 的 app_metadata 只有控制台 / service_role 能改，
    // 普通账号改不了自己，所以「管理员」这个身份在前端和数据库里都以它为准。
    // 当前登录账号的邮箱（= 登录名 + @tba.local），没登录返回空串
    function myEmail() {
        var current = readSession();
        return current && current.email ? String(current.email).toLowerCase() : '';
    }

    // 改自己的密码：PUT /auth/v1/user，改完当前 token 继续有效
    async function updatePassword(password) {
        var token = await ensureToken();
        if (!token) {
            var notLogged = new Error('还没登录');
            notLogged.status = 401;
            throw notLogged;
        }
        await request('/auth/v1/user', {
            method: 'PUT',
            token: token,
            body: { password: password }
        });
        return true;
    }

    function isAdmin() {
        var current = readSession();
        if (!current || !current.accessToken) return false;
        var parts = String(current.accessToken).split('.');
        if (parts.length < 2) return false;
        try {
            var payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
            while (payload.length % 4) payload += '=';
            var binary = global.atob(payload);
            var bytes = new Uint8Array(binary.length);
            for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            var claims = JSON.parse(new global.TextDecoder('utf-8').decode(bytes));
            var meta = claims && claims.app_metadata;
            return !!(meta && meta.tba_role === 'admin');
        } catch (e) {
            return false;
        }
    }

    // 头像上传到 Storage，返回可以直接放进 img src 的公开地址
    async function uploadPhoto(blob, ext) {
        var token = await ensureToken();
        if (!token) {
            var notLogged = new Error('还没登录编辑账号');
            notLogged.status = 401;
            throw notLogged;
        }
        var suffix = ext || 'jpg';
        var path = 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7) + '.' + suffix;
        var res = await fetch(base() + '/storage/v1/object/' + bucket() + '/' + path, {
            method: 'POST',
            headers: {
                apikey: cfg().anonKey,
                Authorization: 'Bearer ' + token,
                'Content-Type': blob.type || 'image/jpeg',
                'x-upsert': 'true'
            },
            body: blob
        });
        if (!res.ok) {
            var text = await res.text();
            var data = null;
            try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
            var error = new Error((data && (data.message || data.error)) || ('HTTP ' + res.status));
            error.status = res.status;
            throw error;
        }
        return base() + '/storage/v1/object/public/' + bucket() + '/' + path;
    }

    // 换头像时把旧图删掉，免得多余文件占额度；只处理本项目 Storage 里的图
    async function deletePhoto(url) {
        var token = await ensureToken();
        if (!token || !url) return false;
        var marker = '/storage/v1/object/public/' + bucket() + '/';
        var index = String(url).indexOf(marker);
        if (index < 0) return false;
        var path = String(url).slice(index + marker.length);
        try {
            await fetch(base() + '/storage/v1/object/' + bucket() + '/' + path, {
                method: 'DELETE',
                headers: {
                    apikey: cfg().anonKey,
                    Authorization: 'Bearer ' + token
                }
            });
            return true;
        } catch (e) {
            return false;
        }
    }

    global.TbaDb = {
        ready: ready,
        login: login,
        logout: logout,
        session: session,
        myEmail: myEmail,
        updatePassword: updatePassword,
        ensureToken: ensureToken,
        isAdmin: isAdmin,
        fetchPlayers: fetchPlayers,
        updatePlayer: updatePlayer,
        insertPlayer: insertPlayer,
        deletePlayer: deletePlayer,
        uploadPhoto: uploadPhoto,
        deletePhoto: deletePhoto
    };
})(window);
