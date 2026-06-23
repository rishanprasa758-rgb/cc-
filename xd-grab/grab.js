/**
 * 西电选课抢课脚本 - CourseGrab Console 版
 *
 * 使用方法：
 *   1. 打开 https://xk.xidian.edu.cn/xsxk/elective/grablessons?batchId=你的批次号
 *   2. 登录
 *   3. F12 → Console，粘贴整个脚本，回车
 *
 * 自定义课程：修改下面 COURSES 数组
 *   { code: '课号', teacher: '教师名' }
 *
 *   stop()   — 停止
 *   status() — 查看进度
 *   skip()   — 跳过当前卡住的课
 */

// ==================== 你的目标课程（改成你自己的） ====================
const COURSES = [
    { code: '24TS2005', teacher: '丰博' },
    { code: '24IC7242', teacher: '张宁' },
    { code: '24TS1218', teacher: '王雪' },
    { code: '24TS1264', teacher: '吴涛' },
];

// ==================== 基本配置 ====================
const BASE_INTERVAL = 500;   // 基础轮询间隔(ms)
const MAX_INTERVAL  = 5000;  // 退避上限(ms)
const MAX_ATTEMPTS  = 3000;  // 最大尝试次数
const SKIP_AFTER    = 3;     // 连败N次自动跳过当前课程

// ==================== 重复运行保护 ====================
if (window.__ccbRunning) { console.error('⚠️ 已在运行，不要重复粘贴'); throw new Error('已在运行'); }
window.__ccbRunning = true;

// ==================== 状态 ====================
let attempts    = 0;
let failStreak  = 0;
let courseFails = 0;
let currentCode = null;
let stopped     = false;
const grabbed   = [];
const skipped   = new Set();
let lastLogAt   = 0;

// ==================== 控制命令 ====================
window.stop   = () => { stopped = true; window.__ccbRunning = false; console.log('⏹ 已停止'); };
window.status = () => {
    const r = COURSES.filter(c => !grabbed.find(g => g.code === c.code) && !skipped.has(c.code));
    console.log((stopped ? '已停止' : '运行中') + ' | 已抢: ' + (grabbed.length ? grabbed.map(c => c.code).join(',') : '无') + ' | 剩余: ' + r.map(c => c.code).join(',') + ' | 尝试: ' + attempts);
};
window.skip   = () => {
    const n = COURSES.find(c => !grabbed.find(g => g.code === c.code) && !skipped.has(c.code));
    if (n) { skipped.add(n.code); console.log('⏭ 跳过: ' + n.code); }
    else console.log('没有可跳过的课程了');
};

// ==================== 工具 ====================
function delay() { return Math.min(BASE_INTERVAL * Math.pow(1.5, failStreak), MAX_INTERVAL); }

function getCampus() {
    try { return window.grablessonsVue.currentCampus.code; } catch (_) { return 'S'; }
}

// ==================== API ====================
async function searchCourse(code) {
    try {
        const res = await axios.post('/elective/clazz/list', {
            teachingClassType: 'XGKC', campus: getCampus(),
            pageNumber: 1, pageSize: 10, KEY: code, orderBy: ''
        });
        if (res.data?.code !== 200) return [];
        return (res.data.data?.rows || []).filter(r => r.KCH === code);
    } catch (_) { return []; }
}

async function doAdd(section) {
    try {
        const res = await axios.post('/elective/clazz/add', {
            clazzType: 'XGKC', clazzId: section.JXBID, secretVal: section.secretVal
        }, { timeout: 10000 });
        return res.data;
    } catch (_) { return { code: -1, msg: '网络异常' }; }
}

async function verifyGrab(code, maxRetry = 4) {
    for (let i = 0; i < maxRetry; i++) {
        if (i > 0) await new Promise(r => setTimeout(r, 1000));
        try {
            const res = await axios.post('/elective/clazz/list', {
                teachingClassType: 'YXKC', campus: getCampus(),
                pageNumber: 1, pageSize: 50, orderBy: ''
            });
            if (res.data?.code === 200 && res.data.data?.rows?.some(r => r.KCH === code)) return true;
        } catch (_) {}
    }
    return false;
}

function checkSection(sec, target) {
    if (!sec.KRL || sec.KRL - (sec.YXRS || 0) <= 0) {
        console.warn('⚠️ ' + target.code + ' 已满 ' + (sec.YXRS || '?') + '/' + sec.KRL);
        return false;
    }
    return true;
}

// ==================== 主循环 ====================
async function mainLoop() {
    while (!stopped && attempts < MAX_ATTEMPTS) {
        attempts++;
        const target = COURSES.find(c => !grabbed.find(g => g.code === c.code) && !skipped.has(c.code));
        if (!target) {
            console.log('🎉 全部完成！' + grabbed.map(c => c.code).join(', '));
            window.__ccbRunning = false;
            return;
        }
        if (target.code !== currentCode) { currentCode = target.code; courseFails = 0; failStreak = 0; }
        if (attempts - lastLogAt >= 30) {
            lastLogAt = attempts;
            const r = COURSES.filter(c => !grabbed.find(g => g.code === c.code) && !skipped.has(c.code));
            console.log('[' + attempts + '] ' + target.code + ' | 剩余 ' + r.length + ' 门 | 已抢 ' + grabbed.length + ' 门');
        }

        const sections = await searchCourse(target.code);
        if (!sections.length) {
            failStreak++; courseFails++;
            if (courseFails >= SKIP_AFTER) {
                console.warn('⏭ ' + target.code + ' 连败 ' + SKIP_AFTER + ' 次，自动跳过');
                skipped.add(target.code);
                courseFails = 0; failStreak = 0;
            }
            await new Promise(r => setTimeout(r, delay()));
            continue;
        }

        let ok = false;
        for (const sec of sections) {
            if (stopped) break;
            if (!checkSection(sec, target)) continue;

            console.log('🎯 ' + target.code + ' | ' + sec.KCM + ' | ' + sec.SKJS + ' | ' + (sec.YXRS || '?') + '/' + sec.KRL);
            const result = await doAdd(sec);

            if (result.code === 200) {
                console.log('📨 ' + target.code + ' 已提交，验证中...');
                await new Promise(r => setTimeout(r, 1000));
                if (await verifyGrab(target.code)) {
                    console.log('✅ ' + target.code + ' 抢课成功！');
                    grabbed.push({ code: target.code });
                    ok = true; failStreak = 0; courseFails = 0;
                    if (window.grablessonsVue) {
                        window.grablessonsVue.$message({ type: 'success', message: '🎉 ' + target.code + ' 抢课成功！', duration: 8000, showClose: true });
                    }
                    break;
                } else {
                    console.warn('⚠️ ' + target.code + ' 验证失败，重试...');
                }
            } else if ([401, 402, 403].includes(result.code)) {
                console.error('❌ 登录过期！'); stopped = true; window.__ccbRunning = false; return;
            } else {
                console.warn('⚠️ [' + result.code + '] ' + (result.msg || ''));
            }
        }

        if (ok) {
            const r = COURSES.filter(c => !grabbed.find(g => g.code === c.code) && !skipped.has(c.code));
            if (r.length) console.log('📋 剩余 ' + r.length + ' 门: ' + r.map(c => c.code).join(', '));
            await new Promise(r => setTimeout(r, 1000));
        } else {
            failStreak++; courseFails++;
            if (courseFails >= SKIP_AFTER) {
                console.warn('⏭ ' + target.code + ' 连败 ' + SKIP_AFTER + ' 次，自动跳过');
                skipped.add(target.code);
                courseFails = 0; failStreak = 0;
            }
            await new Promise(r => setTimeout(r, delay()));
        }
    }
    if (attempts >= MAX_ATTEMPTS) { console.log('⏰ 达到上限'); status(); window.__ccbRunning = false; }
}

console.log('══════════════════════════');
console.log('🚀 抢课脚本 v2');
COURSES.forEach((c, i) => console.log('  ' + (i + 1) + '. ' + c.code));
console.log('  stop()=停止 | status()=状态 | skip()=跳过');
console.log('══════════════════════════');
mainLoop();
