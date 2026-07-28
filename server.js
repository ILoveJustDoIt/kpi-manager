const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');
const USERS = {
  '1001': { name: '张博栋', role: 'evaluator' },
  '2001': { name: '黄宇',   role: 'employee', personId: 'p001' },
  '2002': { name: '谢卓亭', role: 'employee', personId: 'p002' },
  '2003': { name: '王洪',   role: 'employee', personId: 'p003' },
  '2004': { name: '卢红玉', role: 'employee', personId: 'p004' },
};

const TOKENS = {}; // pin -> { user, expires }
const TOKEN_TTL = 8 * 60 * 60 * 1000; // 8 hours

function generateToken() { return crypto.randomBytes(16).toString('hex'); }

function loadData() {
  try{ return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch(e){ return {persons:[],kpi_categories:[],kpi_templates:[],monthly_kpis:[],monthly_scores:[],monthly_summaries:[],audit_reviews:[],kpi_executors:[],weekly_plans:[]}; }
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function authUser(token) {
  const t = TOKENS[token];
  if (!t || Date.now() > t.expires) return null;
  t.expires = Date.now() + TOKEN_TTL; // refresh
  return t.user;
}

function parseJSON(req, cb) {
  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', () => { try { cb(JSON.parse(body)); } catch(e) { cb(null); } });
}

function ok(res, data) {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(data));
}

function err(res, msg, code = 400) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify({ error: msg }));
}

const MIME = { '.html':'text/html','.js':'application/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.ico':'image/x-icon' };

const server = http.createServer((req, res) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Methods':'GET,POST,OPTIONS', 'Access-Control-Allow-Headers':'Content-Type, Authorization' });
    return res.end();
  }

  const url = new URL(req.url, `http://localhost:${PORT}`);
  
  // API routes
  if (url.pathname === '/api/login') {
    parseJSON(req, body => {
      if (!body || !body.pin) return err(res, '缺少PIN码');
      const user = USERS[body.pin];
      if (!user) return err(res, 'PIN码无效', 401);
      const token = generateToken();
      TOKENS[token] = { user, expires: Date.now() + TOKEN_TTL };
      ok(res, { token, user });
    });
    return;
  }

  if (url.pathname === '/api/logout') {
    const token = req.headers.authorization;
    delete TOKENS[token];
    ok(res, { success: true });
    return;
  }

  if (url.pathname === '/api/me') {
    const user = authUser(req.headers.authorization);
    if (!user) return err(res, '未登录', 401);
    ok(res, { user });
    return;
  }

  if (url.pathname === '/api/data') {
    const user = authUser(req.headers.authorization);
    if (!user) return err(res, '未登录', 401);

    if (req.method === 'GET') {
      const data = loadData();
      if (user.role === 'employee') {
        // Filter to only this person's data
        const pid = user.personId;
        data.persons = data.persons.filter(p => p.id === pid);
        data.kpi_templates = data.kpi_templates.filter(t => t.person_id === pid);
        data.monthly_kpis = data.monthly_kpis.filter(k => k.person_id === pid);
        const kpiIds = new Set(data.monthly_kpis.map(k => k.id));
        data.monthly_scores = data.monthly_scores.filter(s => kpiIds.has(s.monthly_kpi_id));
        data.monthly_summaries = data.monthly_summaries.filter(s => s.person_id === pid);
        data.audit_reviews = data.audit_reviews.filter(a => a.person_id === pid);
        data.kpi_executors = data.kpi_executors.filter(e => kpiIds.has(e.monthly_kpi_id));
        data.weekly_plans = data.weekly_plans.filter(w => kpiIds.has(w.monthly_kpi_id));
      }
      ok(res, data);
    } else if (req.method === 'POST') {
      parseJSON(req, body => {
        if (!body) return err(res, '无效数据');
        if (user.role === 'employee') {
          // Employees can only write their own data
          const pid = user.personId;
          const counts = { ...body._counts || {} };
          delete body._counts;
          // Merge: only update items belonging to this person
          const old = loadData();
          const tables = ['kpi_templates','monthly_kpis','monthly_scores','monthly_summaries','audit_reviews','kpi_executors','weekly_plans'];
          for (const table of tables) {
            if (!body[table]) continue;
            // Remove all old entries for this table belonging to this person
            old[table] = old[table].filter(item => {
              if (table === 'persons') return true;
              if (table === 'kpi_templates' || table === 'monthly_kpis' || table === 'monthly_summaries' || table === 'audit_reviews') {
                return item.person_id !== pid;
              }
              return true; // scores/executors/weekly are handled via kpi_id
            });
            // Add new entries
            for (const item of body[table]) {
              if (table === 'monthly_scores') {
                // Keep other people's scores
                const existing = old[table].find(s => s.monthly_kpi_id === item.monthly_kpi_id);
                if (existing && !item._mine) continue; // don't touch others' scores
              }
              if (table === 'kpi_executors' || table === 'weekly_plans') {
                // Only process items linked to this person's KPIs
                const myKpiIds = new Set(old.monthly_kpis.filter(k => k.person_id === pid).map(k => k.id));
                if (table === 'weekly_plans' && !myKpiIds.has(item.monthly_kpi_id)) continue;
                if (table === 'kpi_executors' && !myKpiIds.has(item.monthly_kpi_id)) continue;
              }
              old[table].push(item);
            }
          }
          saveData(old);
          ok(res, { success: true });
        } else {
          // Evaluator can write everything
          saveData(body);
          ok(res, { success: true });
        }
      });
    }
    return;
  }

  if (url.pathname === '/api/backup') {
    const user = authUser(req.headers.authorization);
    if (!user || user.role !== 'evaluator') return err(res, '只有考核人可备份', 403);
    const data = loadData();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="backup.json"', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(data));
    return;
  }

  if (url.pathname === '/api/init') {
    // First-run: seed default data if empty
    const data = loadData();
    const DEFAULT_PERSONS = [
      {id:'p001',name:'黄宇',department_name:'行政服务',position:'行政部负责人',evaluator:'张博栋',is_active:1},
      {id:'p002',name:'谢卓亭',department_name:'公共关系',position:'公关部负责人',evaluator:'张博栋',is_active:1},
      {id:'p003',name:'王洪',department_name:'数字化服务',position:'数字化服务中心负责人',evaluator:'张博栋',is_active:1},
      {id:'p004',name:'卢红玉',department_name:'新业务HRBP',position:'HRBP',evaluator:'张博栋',is_active:1},
    ];
    const DEFAULT_CATS = [
      {id:'cat01',name:'财务指标',sort_order:1,is_negative:0,is_bonus:0},
      {id:'cat02',name:'运营指标',sort_order:2,is_negative:0,is_bonus:0},
      {id:'cat03',name:'组织指标',sort_order:3,is_negative:0,is_bonus:0},
      {id:'cat04',name:'优秀指标',sort_order:4,is_negative:0,is_bonus:1},
      {id:'cat05',name:'负面绩效清单',sort_order:5,is_negative:1,is_bonus:0},
      {id:'cat06',name:'其他要求',sort_order:6,is_negative:0,is_bonus:0},
    ];
    if (data.persons.length === 0) data.persons = DEFAULT_PERSONS;
    if (data.kpi_categories.length === 0) data.kpi_categories = DEFAULT_CATS;
    saveData(data);
    ok(res, { success: true });
    return;
  }

  // Static file serving
  let filePath = url.pathname === '/' ? '/app.html' : url.pathname;
  filePath = path.join(__dirname, filePath);
  const ext = path.extname(filePath);
  if (MIME[ext]) {
    try {
      const content = fs.readFileSync(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext], 'Access-Control-Allow-Origin': '*' });
      res.end(content);
    } catch(e) {
      res.writeHead(404);
      res.end('Not Found');
    }
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

server.listen(PORT, () => {
  console.log(`KPI Manager server running at http://localhost:${PORT}`);
  // Auto-init
  const data = loadData();
  if (data.persons.length === 0 || data.kpi_categories.length === 0) {
    const DEFAULT_PERSONS = [
      {id:'p001',name:'黄宇',department_name:'行政服务',position:'行政部负责人',evaluator:'张博栋',is_active:1},
      {id:'p002',name:'谢卓亭',department_name:'公共关系',position:'公关部负责人',evaluator:'张博栋',is_active:1},
      {id:'p003',name:'王洪',department_name:'数字化服务',position:'数字化服务中心负责人',evaluator:'张博栋',is_active:1},
      {id:'p004',name:'卢红玉',department_name:'新业务HRBP',position:'HRBP',evaluator:'张博栋',is_active:1},
    ];
    const DEFAULT_CATS = [
      {id:'cat01',name:'财务指标',sort_order:1,is_negative:0,is_bonus:0},
      {id:'cat02',name:'运营指标',sort_order:2,is_negative:0,is_bonus:0},
      {id:'cat03',name:'组织指标',sort_order:3,is_negative:0,is_bonus:0},
      {id:'cat04',name:'优秀指标',sort_order:4,is_negative:0,is_bonus:1},
      {id:'cat05',name:'负面绩效清单',sort_order:5,is_negative:1,is_bonus:0},
      {id:'cat06',name:'其他要求',sort_order:6,is_negative:0,is_bonus:0},
    ];
    if (data.persons.length === 0) data.persons = DEFAULT_PERSONS;
    if (data.kpi_categories.length === 0) data.kpi_categories = DEFAULT_CATS;
    saveData(data);
    console.log('Initial data seeded');
  }
});
