/**
 * 数据库配置（Supabase）
 *
 * 下面几项留空时，页面行为和以前完全一样：只读 data/data.json，不出现编辑按钮。
 * 填好之后，球员数据改从数据库读，卡片上出现铅笔、搜索栏旁边出现「新增球员」，
 * 改完直接写回数据库（头像存 Supabase Storage），所有人刷新都能看到。
 *
 * 怎么拿到这些值，见项目根目录的 supabase-setup.md。
 */
window.TBA_DB = {
    url: '',              // 例如 'https://abcdefghijk.supabase.co'
    anonKey: '',          // 项目设置 → API → anon public
    table: 'players',     // 表名，用建表脚本里的默认值就行
    editEmail: '',        // 共用编辑账号的邮箱（只是用来预填，方便一点）
    photoBucket: 'photos' // 头像存储桶，和建表脚本里一致
};
