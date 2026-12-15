/**
 * 球员姓名拼音检索
 * 只收录常用姓氏与姓名用字，新增球员遇到生僻字时，拼音搜不到但汉字仍可搜，
 * 需要时往 TABLE 里补一条即可（一个字 -> 不带声调的拼音）。
 */
(function (global, factory) {
    if (typeof module === 'object' && typeof module.exports === 'object') {
        module.exports = factory();
    } else {
        global.TbaPinyin = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    var TABLE = {
        // 常见姓氏
        王: 'wang', 李: 'li', 张: 'zhang', 刘: 'liu', 陈: 'chen', 杨: 'yang', 黄: 'huang',
        赵: 'zhao', 吴: 'wu', 周: 'zhou', 徐: 'xu', 孙: 'sun', 马: 'ma', 朱: 'zhu',
        胡: 'hu', 郭: 'guo', 何: 'he', 高: 'gao', 林: 'lin', 罗: 'luo', 郑: 'zheng',
        梁: 'liang', 谢: 'xie', 宋: 'song', 唐: 'tang', 许: 'xu', 韩: 'han', 冯: 'feng',
        邓: 'deng', 曹: 'cao', 彭: 'peng', 曾: 'zeng', 肖: 'xiao', 田: 'tian', 董: 'dong',
        袁: 'yuan', 潘: 'pan', 于: 'yu', 蒋: 'jiang', 蔡: 'cai', 余: 'yu', 杜: 'du',
        叶: 'ye', 程: 'cheng', 苏: 'su', 魏: 'wei', 吕: 'lv', 丁: 'ding', 任: 'ren',
        沈: 'shen', 姚: 'yao', 卢: 'lu', 姜: 'jiang', 崔: 'cui', 钟: 'zhong', 谭: 'tan',
        陆: 'lu', 汪: 'wang', 范: 'fan', 金: 'jin', 石: 'shi', 廖: 'liao', 贾: 'jia',
        夏: 'xia', 韦: 'wei', 付: 'fu', 方: 'fang', 白: 'bai', 邹: 'zou', 孟: 'meng',
        熊: 'xiong', 秦: 'qin', 邱: 'qiu', 江: 'jiang', 尹: 'yin', 薛: 'xue', 闫: 'yan',
        段: 'duan', 雷: 'lei', 侯: 'hou', 龙: 'long', 史: 'shi', 陶: 'tao', 黎: 'li',
        贺: 'he', 顾: 'gu', 毛: 'mao', 郝: 'hao', 龚: 'gong', 邵: 'shao', 万: 'wan',
        钱: 'qian', 严: 'yan', 覃: 'qin', 武: 'wu', 戴: 'dai', 莫: 'mo', 孔: 'kong',
        向: 'xiang', 汤: 'tang', 常: 'chang', 倪: 'ni', 窦: 'dou', 傅: 'fu', 齐: 'qi',

        // 姓名常用字
        安: 'an', 宝: 'bao', 彬: 'bin', 博: 'bo', 搏: 'bo', 才: 'cai', 灿: 'can',
        超: 'chao', 晨: 'chen', 辰: 'chen', 成: 'cheng', 川: 'chuan', 春: 'chun',
        达: 'da', 大: 'da', 丹: 'dan', 德: 'de', 迪: 'di', 东: 'dong', 冬: 'dong',
        飞: 'fei', 峰: 'feng', 锋: 'feng', 刚: 'gang', 钢: 'gang', 光: 'guang',
        广: 'guang', 贵: 'gui', 国: 'guo', 海: 'hai', 晗: 'han', 涵: 'han', 航: 'hang',
        豪: 'hao', 浩: 'hao', 皓: 'hao', 红: 'hong', 宏: 'hong', 洪: 'hong', 华: 'hua',
        辉: 'hui', 慧: 'hui', 健: 'jian', 杰: 'jie', 竞: 'jing', 静: 'jing',
        军: 'jun', 俊: 'jun', 凯: 'kai', 康: 'kang', 昆: 'kun', 阔: 'kuo', 磊: 'lei',
        力: 'li', 立: 'li', 良: 'liang', 亮: 'liang', 霖: 'lin', 玲: 'ling', 福: 'fu',
        明: 'ming', 铭: 'ming', 楠: 'nan', 南: 'nan', 宁: 'ning', 鹏: 'peng',
        平: 'ping', 佩: 'pei', 启: 'qi', 琪: 'qi', 强: 'qiang', 清: 'qing', 庆: 'qing',
        秋: 'qiu', 权: 'quan', 荣: 'rong', 睿: 'rui', 瑞: 'rui', 山: 'shan', 上: 'shang',
        少: 'shao', 升: 'sheng', 胜: 'sheng', 世: 'shi', 帅: 'shuai',
        爽: 'shuang', 顺: 'shun', 硕: 'shuo', 松: 'song', 涛: 'tao', 天: 'tian',
        铁: 'tie', 婷: 'ting', 同: 'tong', 威: 'wei', 伟: 'wei', 文: 'wen',
        熙: 'xi', 曦: 'xi', 喜: 'xi', 翔: 'xiang', 祥: 'xiang', 晓: 'xiao', 笑: 'xiao',
        新: 'xin', 心: 'xin', 鑫: 'xin', 星: 'xing', 兴: 'xing', 轩: 'xuan', 玄: 'xuan',
        学: 'xue', 旭: 'xu', 亚: 'ya', 岩: 'yan', 阳: 'yang', 洋: 'yang', 耀: 'yao',
        业: 'ye', 一: 'yi', 毅: 'yi', 义: 'yi', 易: 'yi', 永: 'yong', 勇: 'yong',
        友: 'you', 宇: 'yu', 雨: 'yu', 昱: 'yu', 玉: 'yu', 钰: 'yu', 语: 'yu', 元: 'yuan',
        远: 'yuan', 云: 'yun', 泽: 'ze', 增: 'zeng', 展: 'zhan', 哲: 'zhe', 振: 'zhen',
        正: 'zheng', 政: 'zheng', 志: 'zhi', 智: 'zhi', 中: 'zhong', 忠: 'zhong',
        自: 'zi', 子: 'zi', 宗: 'zong', 祖: 'zu', 长: 'chang', 昂: 'ang', 舜: 'shun',

        // 昵称常用字（哥、老、小、阿这类外号）
        哥: 'ge', 姐: 'jie', 弟: 'di', 总: 'zong', 老: 'lao', 小: 'xiao', 阿: 'a',
        神: 'shen', 人: 'ren', 队: 'dui', 皮: 'pi', 猪: 'zhu', 绿: 'lv', 砸: 'za',
        屁: 'pi', 股: 'gu', 软: 'ruan', 豆: 'dou', 猷: 'you', 连: 'lian', 房: 'fang',
        包: 'bao', 胖: 'pang', 瘦: 'shou', 猛: 'meng', 快: 'kuai', 炸: 'zha',
        球: 'qiu', 牛: 'niu', 虎: 'hu', 豹: 'bao', 鹰: 'ying', 狼: 'lang',
        二: 'er', 三: 'san', 四: 'si', 五: 'wu', 六: 'liu', 七: 'qi', 八: 'ba', 九: 'jiu',
        十: 'shi', 甲: 'jia', 乙: 'yi', 丙: 'bing'
    };

    // 姓名 -> 音节数组，例如「李正南」=> ['li', 'zheng', 'nan']
    function syllablesOf(name) {
        var out = [];
        if (!name) return out;
        Array.from(String(name)).forEach(function (ch) {
            var py = TABLE[ch];
            if (py) out.push(py);
        });
        return out;
    }

    function firstChar(text) {
        return text ? text.charAt(0) : '';
    }

    // 逐字前缀链：lbo => li + bo，lizh => li + zheng…
    function chainMatch(query, syllables, qi, si) {
        if (qi >= query.length) return true;
        if (si >= syllables.length) return false;

        var syllable = syllables[si];
        for (var len = syllable.length; len >= 1; len--) {
            if (query.substr(qi, len) === syllable.substr(0, len)
                && chainMatch(query, syllables, qi + len, si + 1)) {
                return true;
            }
        }
        return false;
    }

    /**
     * 匹配等级
     * 1 = 汉字命中（最优）
     * 2 = 整段拼音或首字母命中（libo / lb / lzn）
     * 3 = 逐字前缀（lbo / lizh，模糊兜底）
     * 0 = 不匹配
     */
    function matchTier(name, query) {
        var q = String(query || '').trim().toLowerCase().replace(/\s+/g, '');
        if (!q) return 1;
        if (String(name).toLowerCase().indexOf(q) >= 0) return 1;

        var syllables = syllablesOf(name);
        if (!syllables.length) return 0;

        var full = syllables.join('');
        var initials = syllables.map(firstChar).join('');
        var boundaries = [];
        var acc = 0;
        syllables.forEach(function (syllable) {
            acc += syllable.length;
            boundaries.push(acc);
        });

        // 拼音前缀必须落在完整音节上，'li' 命中李而不是刘(liu)
        if (full.indexOf(q) === 0 && boundaries.indexOf(q.length) >= 0) return 2;
        if (initials.indexOf(q) === 0) return 2;
        if (chainMatch(q, syllables, 0, 0)) return 3;
        return 0;
    }

    return {
        TABLE: TABLE,
        syllablesOf: syllablesOf,
        matchTier: matchTier
    };
});
