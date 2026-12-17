(function () {
  const orcaApi = window.orca;
  const $ = (id) => document.getElementById(id);

  const CACHE_CFG_KEY = 'agent-workbench:cfg-cache';
  const CACHE_ENV_KEY = 'agent-workbench:env-cache';
  const RULES_CACHE_KEY = 'agent-workbench:rules-cache';
  const DEFAULT_DEEP_ASK_ID = 'builtin_orca_deep_ask';

  const FALLBACK_AGENTS = [
    { id: 'antigravity', name: 'Antigravity', isDefault: true },
    { id: 'dsh', name: 'DeepSeek Harness', isDefault: false },
    { id: 'codex', name: 'Codex', isDefault: false },
    { id: 'claude', name: 'Claude', isDefault: false }
  ];

  const EFFORT_LABELS = {
    off: 'off（关闭）',
    low: 'low（轻量）',
    medium: 'medium（中等）',
    high: 'high（高强度）',
    xhigh: 'xhigh（极高）',
    max: 'max（最高）',
    ultra: 'ultra（极致）'
  };
  const DEFAULT_EFFORTS = ['low', 'medium', 'high', 'xhigh'];

  const DEEP_ASK_RULES = [
    '目标定得更高更彻底，不要最小改动、不要打补丁式的方案；',
    '开始前，先用你自己的话复述我的目标和我要解决的问题，先别执行；',
    '每次只问我一个问题，挖出我没说的：我怎么做决定、从哪拿信息、怎么检查结果；',
    '如果我表达不清，先给我 8-12 个这个领域专家会用的专业词，再用专业语言重写需求；',
    '让任务更深而不是更大，说出顶级专家会做而我没问的事，该看的一手材料、具体方法工具、能证明结果正确的客观证据；',
    '所有结论都要实证，给我可以检验的证据，而不是只说“已完成”。'
  ];

  const BUILTIN_CN_DESC = {
    'orca-cli': ['Orca CLI 工作树与终端', '操作 Orca 工作树、文件夹上下文、终端、自动化与内置浏览器'],
    'orca-computer-use': ['后台操控桌面软件', '通过无障碍树在后台点击、输入、截图操作本地原生软件和外部浏览器，不抢键鼠'],
    'orchestration': ['Orca 多 Agent 编排', '在独立 Orca 工作树中拉起多个 Agent 并行协作并回收结果'],
    'orca-per-workspace-env': ['工作区环境配方', '配置与排障 Orca 按工作区隔离的容器/沙箱/VM 运行环境配方'],
    'run-workflow': ['Python 多 Agent 工作流', '编写并运行 Python 编排脚本，扇出并行调度大量 Agent 与工具任务'],
    'agy-customizations': ['Antigravity 自定义指南', '创建与排查 Antigravity 的 Skill、规则、插件、Hook 与 MCP 服务'],
    'antigravity-guide': ['Antigravity 使用手册', 'Antigravity CLI、IDE、快捷键与配置体系速查'],
    'conversations': ['会话管理接口', '通过本地 HTTP 接口列出、新建、重命名、归档、置顶或删除对话'],
    'swarm_monitor': ['蜂群监控巡检', '定时巡检蜂群是否卡住并唤醒对应成员推进'],
    'swarm_pane': ['蜂群总览面板', '维护蜂群 UI 总览的目标、任务分组与进度时间线']
  };

  const CUSTOM_MODE_TEMPLATES = {
    scaffold: {
      title: '项目架构初始化',
      hint: '新工作区建四件骨架：项目规则 / SESSION-STATE / CLAUDE / AGENTS',
      prompt: [
        '我现在已经进入一个新工程项目的工作区。',
        '',
        '请你先不要写业务代码，先帮我建立并完善本项目的协作架构。你可以主动询问我项目定位、使用对象、技术栈、启动方式、部署方式、数据库、仓库地址及禁止事项；一次只问一个关键问题，等我回答后再继续。',
        '',
        '请按以下顺序执行：',
        '',
        '1. 先检查当前工作区根目录已有文件和目录。',
        '2. 判断这是新项目还是已有项目。',
        '3. 如果发现已有 AGENTS.md、CLAUDE.md、README.md、项目交接文档或类似规则文件，先读取并提炼真实信息，不要覆盖原有有效内容。',
        '4. 在当前工作区根目录建立或完善以下四个核心文件：',
        '',
        '- 【项目名】多Agent协作.md（项目定位、项目边界、技术栈与入口、专属口径、运维与部署、禁止事项）',
        '- SESSION-STATE.md（现在做到哪、已验证 / 未验证、下一步、卡点与失败尝试）',
        '- CLAUDE.md（适用于当前项目的 Claude 规则入口，不重复拷贝完整正文）',
        '- AGENTS.md（当前项目真正需要的 Agent 规则正文，与项目规则和当前状态保持一致）',
        '',
        '5. 所有文件使用 UTF-8 无 BOM、LF 换行。',
        '6. 不编造技术栈、命令、数据库、账号、域名或部署信息；不知道的内容明确写“待补充”。',
        '7. 不读取、不记录、不打印密码、令牌、数据库连接串或隐私信息。',
        '8. 不删除、不移动、不覆盖已有用户文件；如果发现冲突，先询问我。',
        '9. 完成后逐个检查四个文件是否存在，并报告文件路径、大小、结构校验结果及待补充项。',
        '10. 最后更新 SESSION-STATE.md，记录本次初始化和验证证据。'
      ].join('\n')
    },
    review: {
      title: '严格代码复核',
      hint: '只找真问题，不夸不凑数，逐条给文件行号与证据',
      prompt: '请以严格代码复核视角检查本次改动：只列真实风险、边界漏洞、回归隐患与未同步项，每条必须附具体文件路径、行号与可复现证据，不要客套凑字数。'
    },
    release: {
      title: '发版前自检',
      hint: '语法检查 + 构建校验 + 核心链路回归，不留未验项',
      prompt: '发布前请逐项完成：1）语法与构建校验；2）确认敏感文件未入 git；3）真实验证核心链路；4）按证据覆盖矩阵逐项汇报结果，未测项必须标 [未验证]。'
    },
    bugfix: {
      title: '只修根因不乱改',
      hint: '先定位源头再动手，排查同类隐患一次根除',
      prompt: '请先定位报错或异常的真实根因，再一次性把同类源头隐患和上下游写入点彻底修干净；不要做表面打补丁，也不要顺手改动无关功能。'
    },
    starter: {
      title: '开局通用提示词',
      hint: '已有项目的新窗口接手：先读规则与交接文档，再定位改动位置',
      prompt: [
        '【新窗口开局 · 接手与开工准备】',
        '',
        '我现在已经进入一个**已有项目**的工作区。请严格按下面顺序执行，任何一步没做完，不许进入下一步动手改代码：',
        '',
        '## 第一步：先读规则，不要先读代码',
        '1. 列出当前工作区根目录的文件和目录，确认项目根位置。',
        '2. 读取项目规则文件（如 `AGENTS.md`、`CLAUDE.md`、`*多Agent协作.md`）。',
        '3. 读取当前状态文档 `SESSION-STATE.md`（如有），确认真实进展与已知卡点。',
        '4. 如有 `README.md` 或 `TASKS/` 交接文档，一并速览。',
        '读完后，用不超过 10 行复述项目定位、技术栈入口、当前阶段与已知卡点；如任务与文档冲突先向我确认。',
        '',
        '## 第二步：先定位，再提方案',
        '- 按关键字全仓检索定位真实文件、函数与样式，不靠猜；',
        '- 列出改动文件清单与明确不动的文件范围，待我确认后再动手。',
        '',
        '## 第三步：执行与实证交付',
        '- 遇到报错或权限拦截说明原因并给出下一步，不静默跳过；',
        '- 只有真跑过验证命令的才写「已验证」，没跑的必须标注「未验证」；',
        '- 收尾时同步更新状态文档并给出完成总账。'
      ].join('\n')
    }
  };

  const state = {
    activeTab: 'dispatch',
    seenSkillsTab: false,
    roles: [],
    presetId: 'balanced',
    deepBrief: false,
    kickoffModes: [],
    localSkills: [],
    localSkillMap: {},
    dirty: false,
    env: { agents: [], modelsByAgent: {}, detectedAt: '' },
    lastScan: null,
    skillFilter: 'all',
    skillQuery: '',
    customRoles: new Set(),
    expandedRoles: new Set(),
    rules: [],
    ruleFilter: 'all',
    editingRuleId: null
  };

  let autoSaveTimer = null;
  let isAutoSaving = false;

  /* ==================== 工具函数 ==================== */

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  function readCache(key) {
    try {
      const s = localStorage.getItem(key);
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  }

  function writeCache(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch { /* ignore */ }
  }

  async function copyText(text) {
    const str = String(text ?? '');
    if (!str) return false;
    if (orcaApi && orcaApi.plugin) {
      try {
        const res = await orcaApi.plugin.request('clipboard.copy', { text: str });
        if (res && res.ok) return true;
      } catch { /* fallback below */ }
    }
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = str;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    }
  }

  function flashButton(btn, labelText, stateClass) {
    if (!btn) return;
    const lbl = btn.querySelector('.btn-label') || btn;
    if (!btn.dataset.origLabel) btn.dataset.origLabel = lbl.textContent;
    clearTimeout(Number(btn.dataset.timer || 0));
    lbl.textContent = labelText;
    btn.classList.remove('state-ok', 'state-danger', 'state-update');
    if (stateClass) btn.classList.add(stateClass);
    const t = setTimeout(() => {
      lbl.textContent = btn.dataset.origLabel;
      btn.classList.remove('state-ok', 'state-danger');
      if (btn.dataset.updReady === '1') btn.classList.add('state-update');
    }, 2000);
    btn.dataset.timer = String(t);
  }

  async function requestWithRetry(name, input, tries = 3) {
    let lastErr;
    for (let i = 0; i < tries; i++) {
      try {
        return await orcaApi.plugin.request(name, input);
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 320));
      }
    }
    throw lastErr;
  }

  /* ==================== Agent & 模型辅助 ==================== */

  function agentClass(agent) {
    const a = String(agent || '').toLowerCase();
    if (a.includes('antigravity') || a.includes('gemini')) return 'agent-gemini';
    if (a.includes('claude')) return 'agent-claude';
    if (a.includes('codex')) return 'agent-codex';
    if (a.includes('opencode') || a === 'dsh' || a.includes('deepseek')) return 'agent-opencode';
    return 'agent-other';
  }

  function getAgentOptions(currentAgent) {
    const list = state.env.agents.length > 0 ? state.env.agents : FALLBACK_AGENTS;
    const opts = list.map((a) => ({
      value: a.id,
      label: a.isDefault ? `${a.name}（本机默认）` : a.name
    }));
    if (currentAgent && !opts.some((o) => o.value === currentAgent)) {
      opts.push({ value: currentAgent, label: `${currentAgent}（未检测到）` });
    }
    return opts;
  }

  function getDetectedModels(agent) {
    const raw = state.env.modelsByAgent[agent];
    if (Array.isArray(raw) && raw.length > 0) return raw;
    if (agent === 'antigravity') {
      return [
        { id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'] },
        { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'] },
        { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] }
      ];
    }
    if (agent === 'dsh') {
      return [
        { id: '["deepseek-official","deepseek-flash"]', label: 'DeepSeek-V4.1-Flash', efforts: ['off', 'low', 'high', 'max'] },
        { id: '["deepseek-official","deepseek-v4-pro"]', label: 'DeepSeek-V4-Pro', efforts: ['off', 'low', 'high', 'max'] },
        { id: '["deepseek-official","deepseek-v4-flash"]', label: 'deepseek-v4-flash', efforts: ['off', 'low', 'high', 'max'] }
      ];
    }
    return [];
  }

  function getModelOptions(agent) {
    const detected = getDetectedModels(agent);
    return [
      ...detected.map((m) => ({ value: m.id, label: m.label || m.id })),
      { value: '__custom__', label: '自定义模型名…' }
    ];
  }

  function getEffortOptions(agent, modelId) {
    const detected = getDetectedModels(agent);
    const found = detected.find((m) => m.id === modelId);
    const levels = found && Array.isArray(found.efforts) && found.efforts.length > 0 ? found.efforts : DEFAULT_EFFORTS;
    return [
      { value: 'auto', label: '不指定' },
      ...levels.map((lv) => ({ value: lv, label: EFFORT_LABELS[lv] || lv }))
    ];
  }

  function pickConcreteModel(agent, prefer) {
    const list = getDetectedModels(agent);
    if (list.length === 0) return '';
    if (prefer === 'fast') {
      const hit = list.find((m) => /flash|mini|luna|hydrogen|haiku|lite/i.test(m.id));
      if (hit) return hit.id;
    }
    if (prefer === 'pro') {
      const hit = list.find((m) => /neon|pro|astra|sol|sonnet|reasoner/i.test(m.id));
      if (hit) return hit.id;
    }
    return list[0].id;
  }

  function buildAdaptivePresets() {
    const list = state.env.agents.length > 0 ? state.env.agents : FALLBACK_AGENTS;
    const ids = list.map((a) => a.id);
    const primary = (list.find((a) => a.isDefault) || list[0] || FALLBACK_AGENTS[0]).id;
    const coder = ids.includes('codex') ? 'codex' : ids.includes('claude') ? 'claude' : primary;
    const liteAgent = ids.includes('opencode') ? 'opencode' : ids.includes('dsh') ? 'dsh' : primary;
    const effOf = (agent, level) => (agent === 'opencode' ? 'auto' : level);

    const primaryPro = pickConcreteModel(primary, 'pro') || 'gemini-4-neon';
    const primaryFast = pickConcreteModel(primary, 'fast') || primaryPro;
    const coderPro = pickConcreteModel(coder, 'pro') || 'gpt-5';
    const litePro = pickConcreteModel(liteAgent, 'pro') || primaryPro;
    const liteFast = pickConcreteModel(liteAgent, 'fast') || primaryFast;

    return {
      balanced: [
        { id: 'complex', label: '复杂任务 / 架构复核', agent: 'antigravity', model: 'gemini-4-neon', effort: 'low', enabled: true },
        { id: 'backend', label: '核心开发 / 工程实现', agent: 'antigravity', model: 'gemini-4-neon', effort: 'high', enabled: true },
        { id: 'medium', label: '局部实现 / 单元测试', agent: 'antigravity', model: 'gemini-4-neon', effort: 'low', enabled: true },
        { id: 'light', label: '普通检索 / 机械修改', agent: 'dsh', model: '["deepseek-official","deepseek-flash"]', effort: 'auto', enabled: true },
        { id: 'video', label: '视频生成', agent: 'antigravity', model: 'gemini-4-neon', effort: 'medium', enabled: true }
      ],
      turbo: [
        { id: 'complex', label: '复杂任务 / 架构复核', agent: 'antigravity', model: 'gemini-4-carbon', effort: 'medium', enabled: true },
        { id: 'backend', label: '核心开发 / 工程实现', agent: 'antigravity', model: 'gemini-4-carbon', effort: 'high', enabled: true },
        { id: 'medium', label: '局部实现 / 单元测试', agent: 'antigravity', model: 'gemini-4-neon', effort: 'medium', enabled: true },
        { id: 'light', label: '普通检索 / 机械修改', agent: 'dsh', model: '["deepseek-official","deepseek-v4-pro"]', effort: 'auto', enabled: true },
        { id: 'video', label: '视频生成', agent: 'antigravity', model: 'gemini-4-carbon', effort: 'high', enabled: true }
      ],
      economy: [
        { id: 'complex', label: '复杂任务 / 架构复核', agent: liteAgent, model: litePro, effort: 'auto', enabled: true },
        { id: 'backend', label: '核心开发 / 工程实现', agent: coder, model: coderPro, effort: effOf(coder, 'medium'), enabled: true },
        { id: 'medium', label: '局部实现 / 单元测试', agent: liteAgent, model: liteFast, effort: 'auto', enabled: true },
        { id: 'light', label: '普通检索 / 机械修改', agent: liteAgent, model: liteFast, effort: 'auto', enabled: true },
        { id: 'video', label: '视频生成', agent: 'antigravity', model: 'gemini-4-neon', effort: 'low', enabled: true }
      ]
    };
  }

  /* ==================== 提示词与指令拼装 ==================== */

  function ensureKickoffModes(raw, legacyDeepBrief) {
    const list = Array.isArray(raw) ? raw : [];
    const out = [];
    const seen = new Set();
    let hasBuiltin = false;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '').trim();
      if (!id || seen.has(id)) continue;
      const kind = item.kind === 'builtin' || item.kind === 'skill' || item.kind === 'custom' ? item.kind : 'custom';
      if (id === DEFAULT_DEEP_ASK_ID || (kind === 'builtin' && item.skillSlug === 'orca-deep-ask')) {
        hasBuiltin = true;
        seen.add(DEFAULT_DEEP_ASK_ID);
        out.push({
          id: DEFAULT_DEEP_ASK_ID,
          kind: 'builtin',
          title: '开局先做深度追问',
          hint: '先复述、每次只问 1 题、8-12 专业词重写、实证交付',
          enabled: Boolean(item.enabled),
          skillSlug: 'orca-deep-ask'
        });
        continue;
      }
      seen.add(id);
      out.push({
        id,
        kind,
        title: String(item.title || '').trim() || (kind === 'skill' ? String(item.skillSlug || '未命名 Skill') : '自定义提示词'),
        hint: String(item.hint || '').trim(),
        enabled: Boolean(item.enabled),
        ...(item.skillSlug ? { skillSlug: String(item.skillSlug).trim() } : {}),
        ...(item.promptText !== undefined ? { promptText: String(item.promptText) } : {})
      });
    }
    if (!hasBuiltin) {
      out.unshift({
        id: DEFAULT_DEEP_ASK_ID,
        kind: 'builtin',
        title: '开局先做深度追问',
        hint: '先复述、每次只问 1 题、8-12 专业词重写、实证交付',
        enabled: Boolean(legacyDeepBrief),
        skillSlug: 'orca-deep-ask'
      });
    }
    return out;
  }

  function getModePreviewData(mode) {
    const map = state.localSkillMap || {};
    if (mode.kind === 'builtin' && mode.skillSlug === 'orca-deep-ask') {
      const live = map['orca-deep-ask'];
      const lines = live && Array.isArray(live.previewLines) && live.previewLines.length >= 6
        ? live.previewLines.slice(0, 6)
        : DEEP_ASK_RULES;
      return { header: '$orca-deep-ask · 完整 6 条开局约束', type: 'list', lines };
    }
    if (mode.kind === 'skill') {
      const slug = mode.skillSlug || '';
      const live = map[slug];
      if (live && Array.isArray(live.previewLines) && live.previewLines.length) {
        return { header: `$${slug} · 实时读取 SKILL.md`, type: 'list', lines: live.previewLines };
      }
      return {
        header: `$${slug} · 已挂载本地 Skill`,
        type: 'text',
        text: mode.hint || '开启后将注入该 Skill 调用指令，由 Agent 读取完整 SKILL.md 执行。'
      };
    }
    return {
      header: `${mode.title} · 自定义提示词`,
      type: 'text',
      text: String(mode.promptText || '').trim() || '（尚未填写正文，点击“编辑”补充）'
    };
  }

  function composeMultiAgentBrief() {
    const roles = state.roles.filter((r) => r && r.enabled !== false);
    const lines = [
      '【多 Agent 协作分工指令】请当前主会话作为协调者，按以下子代理分工拆解任务、并行派发并在完成后验收汇总：'
    ];
    for (const r of roles) {
      const eff = r.effort && r.effort !== 'auto' ? ` (effort=${r.effort})` : '';
      lines.push(`- ${r.label}：${r.agent} / ${r.model || '默认模型'}${eff}`);
    }
    return lines.join('\n');
  }

  function composeSingleOrSelectedModes(modes) {
    const lines = [];
    for (const m of modes) {
      if (m.kind === 'builtin' && m.skillSlug === 'orca-deep-ask') {
        const pv = getModePreviewData(m);
        const rules = pv.type === 'list' ? pv.lines : DEEP_ASK_RULES;
        lines.push(
          '$orca-deep-ask',
          '【开局硬门控：先完整执行以下六条规范，在获得我明确确认前，严禁写代码、严禁改文件或启动子代理】',
          ...rules.map((rule, i) => `${i + 1}. ${rule}`)
        );
      } else if (m.kind === 'skill' && m.skillSlug) {
        const live = state.localSkillMap[m.skillSlug];
        lines.push(`$${m.skillSlug}`);
        if (live && live.rawSnippet) {
          lines.push(`【挂载 Skill：${m.title}（严格遵循 $${m.skillSlug}）】`, live.rawSnippet);
        } else if (m.hint) {
          lines.push(`【挂载 Skill：${m.title}】${m.hint}`);
        }
      } else if (m.kind === 'custom') {
        const body = String(m.promptText || '').trim();
        if (body) lines.push(`【${m.title}】`, body);
      }
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  function getMountedRulesText() {
    const mounted = (state.rules || []).filter((r) => r && r.enabled && r.content && r.content.trim());
    if (!mounted.length) return '';
    const ordered = [
      ...mounted.filter((r) => r.scope === 'global'),
      ...mounted.filter((r) => r.scope !== 'global')
    ];
    return ordered
      .map((r) => {
        const tag = r.scope === 'global' ? '总规则' : '项目规则';
        const loc = r.folder ? `（${r.folder}）` : '';
        return `【${tag}：${r.name || '未命名规则'}${loc}】\n${r.content.trim()}`;
      })
      .join('\n\n');
  }

  /* ==================== Tab 1 渲染与交互 ==================== */

  function syncHeaderButtons() {
    const scanBtn = $('scanBtn');
    if (scanBtn) {
      const aCnt = state.env.agents.length;
      const sCnt = state.localSkills.length;
      const parts = [];
      if (aCnt) parts.push(`${aCnt} 个 Agent`);
      if (sCnt) parts.push(`本地 Skill ${sCnt} 个`);
      scanBtn.title = parts.length
        ? `已探测：${parts.join(' · ')}（点击重新扫描本机 Agent 与模型）`
        : '重新识别本机已安装的 Agent 与可用模型';
    }
    document.querySelectorAll('#presetRow .preset-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.preset === state.presetId);
    });
  }

  function formatRoleBrief(r) {
    const modelId = String(r.model || '').trim();
    if (!modelId) return '未指定模型';
    const detected = getDetectedModels(r.agent);
    const found = detected.find((m) => m.id === modelId);
    const modelLabel = found && found.label ? found.label : modelId;
    const effStr = r.effort && r.effort !== 'auto' ? ` · ${r.effort}` : '';
    return `${modelLabel}${effStr}`;
  }

  function renderRoles() {
    const container = $('rolesList');
    if (!container) return;
    container.innerHTML = state.roles
      .map((r) => {
        const isOn = r.enabled !== false;
        const isOC = r.agent === 'opencode';
        const isExpanded = state.expandedRoles.has(r.id);

        const agentOpts = getAgentOptions(r.agent);
        const modelOpts = getModelOptions(r.agent);
        const isKnownModel = modelOpts.some((o) => o.value === r.model && o.value !== '__custom__');
        const showCustom = state.customRoles.has(r.id) || !isKnownModel;
        const selectedModelOpt = showCustom ? '__custom__' : r.model;
        const effortOpts = getEffortOptions(r.agent, r.model);
        const brief = formatRoleBrief(r);

        return (
          `<article class="role-card${isOn ? '' : ' paused'}${isExpanded ? ' expanded' : ''}" data-role="${esc(r.id)}">` +
            `<div class="role-top" data-toggle-expand="${esc(r.id)}" role="button" tabindex="0" aria-expanded="${isExpanded ? 'true' : 'false'}">` +
              `<div class="role-left">` +
                `<div class="role-head-row">` +
                  `<span class="role-name">${esc(r.label || '未命名任务')}</span>` +
                  `<span class="agent-pill ${agentClass(r.agent)}">${esc(r.agent)}</span>` +
                `</div>` +
                `<div class="role-brief" title="${esc(brief)}">${esc(brief)}</div>` +
              `</div>` +
              `<div class="role-right">` +
                `<span class="role-chev" aria-hidden="true">▾</span>` +
                `<label class="switch" title="${isOn ? '点击暂停该角色' : '点击启用该角色'}">` +
                  `<input type="checkbox" data-toggle="${esc(r.id)}" ${isOn ? 'checked' : ''}>` +
                  `<span class="switch-track"></span>` +
                `</label>` +
              `</div>` +
            `</div>` +
            (isExpanded
              ? `<div class="role-form">` +
                  `<div class="field">` +
                    `<label>任务名称</label>` +
                    `<input class="role-input" type="text" data-field="label" data-id="${esc(r.id)}" value="${esc(r.label)}" placeholder="例如：前端重构 / 单元测试 / 文档整理">` +
                  `</div>` +
                  `<div class="field">` +
                    `<label>Agent（自动探测本机）</label>` +
                    `<select class="role-select" data-field="agent" data-id="${esc(r.id)}" ${isOn ? '' : 'disabled'}>` +
                      agentOpts.map((o) => `<option value="${esc(o.value)}" ${o.value === r.agent ? 'selected' : ''}>${esc(o.label)}</option>`).join('') +
                    `</select>` +
                  `</div>` +
                  `<div class="field">` +
                    `<label>模型</label>` +
                    `<select class="role-select" data-field="modelPreset" data-id="${esc(r.id)}" ${isOn ? '' : 'disabled'}>` +
                      modelOpts.map((o) => `<option value="${esc(o.value)}" ${o.value === selectedModelOpt ? 'selected' : ''}>${esc(o.label)}</option>`).join('') +
                    `</select>` +
                  `</div>` +
                  (showCustom
                    ? `<div class="field">` +
                        `<label>自定义模型 ID</label>` +
                        `<input class="role-input" type="text" data-field="modelCustom" data-id="${esc(r.id)}" value="${esc(r.model)}" placeholder="输入 provider/model 或模型 ID" ${isOn ? '' : 'disabled'}>` +
                      `</div>`
                    : '') +
                  `<div class="field">` +
                    `<label>${isOC ? '思考强度（OpenCode --variant）' : '思考强度（--effort）'}</label>` +
                    `<select class="role-select" data-field="effort" data-id="${esc(r.id)}" ${isOn ? '' : 'disabled'}>` +
                      effortOpts.map((o) => `<option value="${esc(o.value)}" ${o.value === (r.effort || 'auto') ? 'selected' : ''}>${esc(o.label)}</option>`).join('') +
                    `</select>` +
                  `</div>` +
                  `<div class="role-card-actions">` +
                    `<button type="button" class="btn btn-xs btn-danger-ghost" data-delete-role="${esc(r.id)}">删除任务</button>` +
                  `</div>` +
                `</div>`
              : '') +
          `</article>`
        );
      })
      .join('');
  }

  function modesByKind(kind) {
    return state.kickoffModes.filter((m) => {
      if (!m) return false;
      if (kind === 'prompt') return m.kind === 'custom';
      return m.kind === 'skill' || m.kind === 'builtin';
    });
  }

  function kickoffItemHtml(m, showSwitch) {
    const tagHtml = m.kind === 'builtin'
      ? `<span class="kickoff-tag tag-skill">$orca-deep-ask</span>`
      : m.kind === 'skill'
        ? `<span class="kickoff-tag tag-skill">$${esc(m.skillSlug || '')}</span>`
        : `<span class="kickoff-tag">自定义</span>`;
    const copyBtnHtml = `<button type="button" class="kickoff-act-btn" data-kact="copy" data-kid="${esc(m.id)}" title="单独复制该条">复制</button>`;
    const actionsHtml = copyBtnHtml + (m.kind === 'builtin'
      ? ''
      : (m.kind === 'custom' ? `<button type="button" class="kickoff-act-btn" data-kact="edit" data-kid="${esc(m.id)}">编辑</button>` : '') +
        `<button type="button" class="kickoff-act-btn" data-kact="del" data-kid="${esc(m.id)}">删</button>`);
    const switchHtml = showSwitch
      ? `<label class="switch" aria-label="开关：${esc(m.title)}">` +
          `<input type="checkbox" data-ktoggle="${esc(m.id)}"${m.enabled ? ' checked' : ''}>` +
          `<span class="switch-track"></span>` +
        `</label>`
      : '';
    return (
      `<div class="kickoff-item${showSwitch && m.enabled ? ' is-on' : ''}" data-kid="${esc(m.id)}">` +
        `<div class="kickoff-copy">` +
          `<div class="kickoff-title-row">` +
            `<span class="kickoff-title" data-ktitle="${esc(m.id)}" title="双击修改显示名称">${esc(m.title)}</span>` +
            tagHtml +
          `</div>` +
          (m.hint ? `<span class="kickoff-hint">${esc(m.hint)}</span>` : '') +
        `</div>` +
        `<div class="kickoff-right">${actionsHtml}${switchHtml}</div>` +
      `</div>`
    );
  }

  function syncUseSkillsBtn() {
    const btn = $('useSkillsBtn');
    if (!btn) return;
    const on = modesByKind('skill').filter((m) => m.enabled);
    const lbl = btn.querySelector('.btn-label');
    if (lbl) lbl.textContent = on.length ? `使用下面的 Skills (${on.length})` : '使用下面的 Skills';
    btn.dataset.origLabel = lbl ? lbl.textContent : '使用下面的 Skills';
    btn.disabled = on.length === 0;
  }

  function renderKickoffModes() {
    const promptBox = $('kickoffList');
    const prompts = modesByKind('prompt');
    if (promptBox) promptBox.innerHTML = prompts.map((m) => kickoffItemHtml(m, false)).join('');
    const emptyTip = $('promptEmptyTip');
    if (emptyTip) emptyTip.hidden = prompts.length > 0;

    const skillBox = $('skillMountList');
    if (skillBox) {
      const skills = modesByKind('skill');
      skillBox.innerHTML = skills.length
        ? skills.map((m) => kickoffItemHtml(m, true)).join('')
        : '<p class="zone-empty-tip">还没有挂载 Skill，点「挂载 Skills」从本机挑选。</p>';
    }
    syncUseSkillsBtn();
  }

  function renderAll() {
    syncHeaderButtons();
    renderRoles();
  }

  function applyConfig(cfg) {
    state.roles = (cfg.roles || [])
      .filter((r) => r && r.id !== 'coordinator')
      .map((r) => {
        let model = String(r.model || '').trim();
        if (!model || model === 'default') {
          model = pickConcreteModel(r.agent, r.id === 'light' ? 'fast' : 'pro') || model;
        }
        return {
          ...r,
          model,
          effort: r.effort || 'auto',
          enabled: r.enabled !== false
        };
      });
    state.presetId = cfg.presetId || 'custom';
    state.kickoffModes = ensureKickoffModes(cfg.kickoffModes, cfg.deepBrief);
    state.deepBrief = state.kickoffModes.some((m) => m.id === DEFAULT_DEEP_ASK_ID && m.enabled);
    state.dirty = false;
    state.customRoles.clear();
    renderKickoffModes();
    renderAll();
  }

  function scheduleAutoSave() {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(async () => {
      state.deepBrief = state.kickoffModes.some((m) => m.id === DEFAULT_DEEP_ASK_ID && m.enabled);
      const payload = {
        roles: state.roles,
        presetId: state.presetId,
        deepBrief: state.deepBrief,
        kickoffModes: state.kickoffModes
      };
      writeCache(CACHE_CFG_KEY, payload);
      if (!orcaApi || !orcaApi.plugin) return;
      isAutoSaving = true;
      try {
        const saved = await orcaApi.plugin.request('routing.save', payload);
        if (saved && Array.isArray(saved.roles)) writeCache(CACHE_CFG_KEY, saved);
        state.dirty = false;
      } catch { /* ignore */ } finally {
        isAutoSaving = false;
      }
    }, 280);
  }

  function updateRole(id, patch, reRender = true) {
    state.roles = state.roles.map((r) => {
      if (r.id !== id) return r;
      const next = { ...r, ...patch };
      if (patch.agent && patch.agent !== r.agent && !patch.model) {
        next.model = pickConcreteModel(patch.agent, id === 'light' ? 'fast' : 'pro');
        state.customRoles.delete(id);
      }
      if (next.effort && next.effort !== 'auto') {
        const allowed = getEffortOptions(next.agent, next.model).map((o) => o.value);
        if (!allowed.includes(next.effort)) next.effort = allowed.includes('high') ? 'high' : 'auto';
      }
      return next;
    });
    state.presetId = 'custom';
    state.dirty = true;
    if (reRender) renderAll();
    else syncHeaderButtons();
    scheduleAutoSave();
  }

  /* 预设切换 */
  if ($('presetRow')) {
    $('presetRow').addEventListener('click', (e) => {
      const chip = e.target.closest('button[data-preset]');
      if (!chip) return;
      const presetKey = chip.dataset.preset;
      const presets = buildAdaptivePresets();
      if (!presets[presetKey]) return;
      state.roles = presets[presetKey];
      state.presetId = presetKey;
      state.customRoles.clear();
      state.dirty = true;
      renderAll();
      scheduleAutoSave();
    });
  }

  /* 角色列表事件 */
  $('rolesList').addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('input[data-toggle]')) {
      updateRole(t.getAttribute('data-toggle'), { enabled: t.checked });
      return;
    }
    const field = t.getAttribute('data-field');
    const id = t.getAttribute('data-id');
    if (!field || !id) return;
    if (field === 'agent') {
      updateRole(id, { agent: t.value });
    } else if (field === 'modelPreset') {
      if (t.value === '__custom__') {
        state.customRoles.add(id);
        renderRoles();
        const inp = $('rolesList').querySelector(`input[data-field="modelCustom"][data-id="${id}"]`);
        if (inp) inp.focus();
      } else {
        state.customRoles.delete(id);
        updateRole(id, { model: t.value });
      }
    } else if (field === 'effort') {
      updateRole(id, { effort: t.value });
    }
  });

  $('rolesList').addEventListener('click', (e) => {
    const delBtn = e.target.closest('button[data-delete-role]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-delete-role');
      state.roles = state.roles.filter((r) => r.id !== id);
      state.expandedRoles.delete(id);
      state.customRoles.delete(id);
      state.presetId = 'custom';
      state.dirty = true;
      renderAll();
      scheduleAutoSave();
      return;
    }
    if (e.target.closest('.switch')) return;
    const head = e.target.closest('.role-top[data-toggle-expand]');
    if (!head) return;
    const id = head.getAttribute('data-toggle-expand');
    if (state.expandedRoles.has(id)) state.expandedRoles.delete(id);
    else state.expandedRoles.add(id);
    renderRoles();
  });

  $('rolesList').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('.switch')) return;
    const head = e.target.closest('.role-top[data-toggle-expand]');
    if (!head || e.target !== head) return;
    e.preventDefault();
    const id = head.getAttribute('data-toggle-expand');
    if (state.expandedRoles.has(id)) state.expandedRoles.delete(id);
    else state.expandedRoles.add(id);
    renderRoles();
  });

  $('rolesList').addEventListener('input', (e) => {
    const t = e.target;
    const field = t.getAttribute('data-field');
    const id = t.getAttribute('data-id');
    if (!field || !id) return;
    if (field === 'label') {
      updateRole(id, { label: t.value }, false);
      const nameEl = t.closest('.role-card')?.querySelector('.role-name');
      if (nameEl) nameEl.textContent = t.value || '未命名任务';
    } else if (field === 'modelCustom') {
      updateRole(id, { model: t.value }, false);
      const briefEl = t.closest('.role-card')?.querySelector('.role-brief');
      const r = state.roles.find((x) => x.id === id);
      if (briefEl && r) {
        const b = formatRoleBrief(r);
        briefEl.textContent = b;
        briefEl.title = b;
      }
    }
  });

  $('addRoleBtn').addEventListener('click', () => {
    const list = state.env.agents.length > 0 ? state.env.agents : FALLBACK_AGENTS;
    const defaultAgent = (list.find((a) => a.isDefault) || list[0] || FALLBACK_AGENTS[0]).id;
    const defaultModel = pickConcreteModel(defaultAgent, 'pro');
    const id = 'custom_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5);
    state.roles.push({
      id,
      label: '自定义任务',
      agent: defaultAgent,
      model: defaultModel,
      effort: defaultAgent === 'opencode' ? 'auto' : 'high',
      enabled: true
    });
    state.expandedRoles.add(id);
    state.presetId = 'custom';
    state.dirty = true;
    renderAll();
    scheduleAutoSave();
    const inp = $('rolesList').querySelector(`input[data-field="label"][data-id="${id}"]`);
    if (inp) {
      inp.focus();
      inp.select();
    }
  });

  /* 顶部开局双按钮 & 协作指令复制 */
  $('copyScaffoldPromptBtn').addEventListener('click', async () => {
    const tpl = CUSTOM_MODE_TEMPLATES.scaffold;
    const text = composeSingleOrSelectedModes([
      { id: 'builtin_scaffold', kind: 'custom', title: tpl.title, enabled: true, promptText: tpl.prompt }
    ]);
    const ok = await copyText(text);
    flashButton($('copyScaffoldPromptBtn'), ok ? '已复制 ✓' : '复制失败', ok ? 'state-ok' : 'state-danger');
  });

  $('copyStarterPromptBtn').addEventListener('click', async () => {
    const tpl = CUSTOM_MODE_TEMPLATES.starter;
    let text = composeSingleOrSelectedModes([
      { id: 'builtin_starter', kind: 'custom', title: tpl.title, enabled: true, promptText: tpl.prompt }
    ]);
    const mountedRules = getMountedRulesText();
    if (mountedRules) text = `${text}\n\n${mountedRules}`;
    const ok = await copyText(text);
    flashButton($('copyStarterPromptBtn'), ok ? '已复制 ✓' : '复制失败', ok ? 'state-ok' : 'state-danger');
  });

  $('copyBtn').addEventListener('click', async () => {
    const ok = await copyText(composeMultiAgentBrief());
    flashButton($('copyBtn'), ok ? '已复制 ✓' : '复制失败', ok ? 'state-ok' : 'state-danger');
  });

  $('useSkillsBtn').addEventListener('click', async () => {
    const btn = $('useSkillsBtn');
    const on = modesByKind('skill').filter((m) => m.enabled);
    if (!on.length) {
      flashButton(btn, '下方没有打开的 Skill', 'state-danger');
      return;
    }
    const ok = await copyText(composeSingleOrSelectedModes(on));
    flashButton(btn, ok ? `已复制 ${on.length} 个 ✓` : '复制失败', ok ? 'state-ok' : 'state-danger');
  });

  $('scanBtn').addEventListener('click', async () => {
    const btn = $('scanBtn');
    const lbl = btn.querySelector('.btn-label');
    btn.disabled = true;
    if (lbl) lbl.textContent = '重扫中…';
    try {
      const [env] = await Promise.all([orcaApi.plugin.request('env.detect'), loadLocalSkillPreviews()]);
      if (env && typeof env === 'object') {
        state.env = env;
        writeCache(CACHE_ENV_KEY, env);
      }
      renderKickoffModes();
      renderAll();
      flashButton(btn, '已重扫 ✓', 'state-ok');
    } catch {
      flashButton(btn, '重扫失败', 'state-danger');
    } finally {
      btn.disabled = false;
    }
  });

  /* 挂载本地 Skill 抽屉与自定义提示词抽屉 */
  async function loadLocalSkillPreviews() {
    if (!orcaApi || !orcaApi.plugin) return;
    try {
      const list = await orcaApi.plugin.request('kickoff.listSkills');
      if (Array.isArray(list)) {
        state.localSkills = list;
        const map = {};
        for (const s of list) {
          if (s && s.slug) map[s.slug] = s;
        }
        state.localSkillMap = map;
        renderSkillPicker();
        syncHeaderButtons();
      }
    } catch { /* ignore */ }
  }

  function renderSkillPicker() {
    const box = $('kickoffSkillPicker');
    if (!box) return;
    const q = String($('kickoffSkillSearch')?.value || '').trim().toLowerCase();
    const mounted = new Set(state.kickoffModes.map((m) => m.skillSlug).filter(Boolean));
    const all = state.localSkills.filter((s) => s && s.slug);
    const hit = (s) => !q || s.slug.toLowerCase().includes(q) || String(s.title || '').toLowerCase().includes(q);
    const list = all.filter((s) => !mounted.has(s.slug) && hit(s));
    const mountedHits = q ? all.filter((s) => mounted.has(s.slug) && hit(s)) : [];
    const totalAvail = all.filter((s) => !mounted.has(s.slug)).length;

    const searchInp = $('kickoffSkillSearch');
    if (searchInp) {
      searchInp.placeholder = totalAvail > 0
        ? `搜索本机 Skill 挂载（共 ${totalAvail} 项可选）…`
        : '搜索本机已安装 Skill…';
    }
    const hint = (text) => `<div class="kickoff-hint">${esc(text)}</div>`;
    if (!list.length) {
      if (!all.length) { box.innerHTML = hint('正在探测本机 Skill…'); return; }
      if (mountedHits.length) {
        box.innerHTML = hint(`匹配项已挂载：${mountedHits.map((s) => s.slug).join('、')}（见上方开关列表）`);
      } else if (q) {
        box.innerHTML = hint(`本机没有名为「${q}」的 Skill`);
      } else {
        box.innerHTML = hint('本机 Skill 都已挂载，见上方开关列表');
      }
      return;
    }
    const skipTip = mountedHits.length
      ? `<div class="kickoff-hint">另有 ${mountedHits.length} 项已挂载：${esc(mountedHits.map((s) => s.slug).join('、'))}</div>`
      : '';
    box.innerHTML = skipTip + list.map((s) => {
      const cn = BUILTIN_CN_DESC[s.slug];
      const dispName = (cn && cn[0]) || s.title || s.slug;
      const dispDesc = (cn && cn[1]) || s.summary || '';
      const tip = [dispName, `$${s.slug}`, dispDesc].filter(Boolean).join('\n');
      return (
        `<button type="button" class="kickoff-skill-opt" data-mount-slug="${esc(s.slug)}" title="${esc(tip)}">` +
          `<span class="kickoff-skill-opt-meta">` +
            `<span class="kickoff-skill-opt-name">${esc(dispName)}</span>` +
            `<span class="kickoff-skill-opt-slug">$${esc(s.slug)}</span>` +
          `</span>` +
          `<span class="kickoff-mini-btn">挂载</span>` +
        `</button>`
      );
    }).join('');
  }

  function openCustomDrawer(editMode) {
    $('kickoffSkillDrawer').hidden = true;
    $('customModeId').value = editMode ? editMode.id : '';
    $('customModeTitle').value = editMode ? editMode.title : '';
    $('customModeHint').value = editMode ? (editMode.hint || '') : '';
    $('customModePrompt').value = editMode ? (editMode.promptText || '') : '';
    $('kickoffCustomDrawer').hidden = false;
    $('customModeTitle').focus();
  }

  $('mountSkillBtn').addEventListener('click', () => {
    $('kickoffCustomDrawer').hidden = true;
    const drawer = $('kickoffSkillDrawer');
    const willOpen = drawer.hidden;
    drawer.hidden = !willOpen;
    if (willOpen) {
      renderSkillPicker();
      void loadLocalSkillPreviews();
      $('kickoffSkillSearch').focus();
    }
  });
  $('closeSkillDrawerBtn').addEventListener('click', () => { $('kickoffSkillDrawer').hidden = true; });
  $('kickoffSkillSearch').addEventListener('input', renderSkillPicker);
  $('kickoffSkillPicker').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mount-slug]');
    if (!btn) return;
    const slug = btn.dataset.mountSlug;
    const info = state.localSkillMap[slug];
    const cn = BUILTIN_CN_DESC[slug];
    state.kickoffModes.push({
      id: 'skill_' + slug + '_' + Date.now().toString(36),
      kind: 'skill',
      title: (cn && cn[0]) || (info && info.title) || slug,
      hint: (cn && cn[1]) || (info && info.summary ? info.summary.slice(0, 48) : `挂载本地 $${slug}`),
      enabled: true,
      skillSlug: slug
    });
    state.dirty = true;
    renderKickoffModes();
    renderSkillPicker();
    scheduleAutoSave();
  });

  $('addCustomModeBtn').addEventListener('click', () => {
    const drawer = $('kickoffCustomDrawer');
    if (!drawer.hidden && !$('customModeId').value) drawer.hidden = true;
    else openCustomDrawer(null);
  });
  $('cancelCustomModeBtn').addEventListener('click', () => { $('kickoffCustomDrawer').hidden = true; });
  $('kickoffTplRow').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-ktpl]');
    if (!chip) return;
    const tpl = CUSTOM_MODE_TEMPLATES[chip.dataset.ktpl];
    if (!tpl) return;
    $('customModeTitle').value = tpl.title;
    $('customModeHint').value = tpl.hint;
    $('customModePrompt').value = tpl.prompt;
    $('customModePrompt').focus();
  });
  $('saveCustomModeBtn').addEventListener('click', () => {
    const editId = String($('customModeId').value || '').trim();
    const title = String($('customModeTitle').value || '').trim();
    const hint = String($('customModeHint').value || '').trim();
    const promptText = String($('customModePrompt').value || '').trim();
    if (!title || !promptText) {
      flashButton($('saveCustomModeBtn'), '请填名称与正文', 'state-danger');
      return;
    }
    if (editId) {
      state.kickoffModes = state.kickoffModes.map((m) => (m.id === editId ? { ...m, title, hint, promptText } : m));
    } else {
      state.kickoffModes.push({
        id: 'custom_mode_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
        kind: 'custom',
        title,
        hint: hint || promptText.slice(0, 32),
        enabled: true,
        promptText
      });
    }
    $('kickoffCustomDrawer').hidden = true;
    state.dirty = true;
    renderKickoffModes();
    scheduleAutoSave();
  });

  /* 挂载提示词 & 挂载 Skill 列表事件代理 */
  $('dispatchHub').addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-ktoggle]');
    if (!inp) return;
    const kid = inp.dataset.ktoggle;
    state.kickoffModes = state.kickoffModes.map((m) => (m.id === kid ? { ...m, enabled: Boolean(inp.checked) } : m));
    state.deepBrief = state.kickoffModes.some((m) => m.id === DEFAULT_DEEP_ASK_ID && m.enabled);
    state.dirty = true;
    renderKickoffModes();
    scheduleAutoSave();
  });

  $('dispatchHub').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-kact]');
    if (!btn) return;
    const act = btn.dataset.kact;
    const kid = btn.dataset.kid;
    const target = state.kickoffModes.find((m) => m.id === kid);
    if (!target) return;
    if (act === 'copy') {
      const text = composeSingleOrSelectedModes([{ ...target, enabled: true }]);
      const ok = await copyText(text);
      clearTimeout(Number(btn.dataset.copyTimer || 0));
      btn.textContent = ok ? '已复制 ✓' : '失败';
      btn.classList.remove('is-copied', 'confirm-del');
      btn.classList.add(ok ? 'is-copied' : 'confirm-del');
      btn.dataset.copyTimer = String(setTimeout(() => {
        if (btn.isConnected) {
          btn.textContent = '复制';
          btn.classList.remove('is-copied', 'confirm-del');
        }
      }, 1700));
      return;
    }
    if (act === 'edit') {
      openCustomDrawer(target);
      return;
    }
    if (act === 'del') {
      if (btn.dataset.confirm !== '1') {
        btn.dataset.confirm = '1';
        btn.textContent = '再点确认';
        btn.classList.add('confirm-del');
        setTimeout(() => {
          if (btn.isConnected && btn.dataset.confirm === '1') {
            btn.dataset.confirm = '';
            btn.textContent = '删';
            btn.classList.remove('confirm-del');
          }
        }, 2400);
        return;
      }
      state.kickoffModes = state.kickoffModes.filter((m) => m.id !== kid);
      state.dirty = true;
      renderKickoffModes();
      renderSkillPicker();
      scheduleAutoSave();
    }
  });

  $('dispatchHub').addEventListener('dblclick', (e) => {
    const titleEl = e.target.closest('.kickoff-title[data-ktitle]');
    if (!titleEl) return;
    const kid = titleEl.dataset.ktitle;
    const target = state.kickoffModes.find((m) => m.id === kid);
    if (!target) return;
    const orig = target.title || '';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'kickoff-title-edit';
    inp.value = orig;
    titleEl.replaceWith(inp);
    inp.focus();
    inp.select();
    let done = false;
    const commit = (save) => {
      if (done) return;
      done = true;
      const next = save ? inp.value.trim() : '';
      if (next && next !== orig) {
        state.kickoffModes = state.kickoffModes.map((m) => (m.id === kid ? { ...m, title: next } : m));
        state.dirty = true;
        scheduleAutoSave();
      }
      renderKickoffModes();
    };
    inp.addEventListener('keydown', (ke) => {
      if (ke.key === 'Enter') { ke.preventDefault(); commit(true); }
      else if (ke.key === 'Escape') { ke.preventDefault(); commit(false); }
    });
    inp.addEventListener('blur', () => commit(true));
  });

  /* 悬停 1.2s 完整提示词/Skill 预览浮层 */
  (function initHoverPreview() {
    const listEl = $('dispatchHub');
    const pop = $('deepBriefPreview');
    if (!listEl || !pop) return;
    let showTimer = null;
    let hideTimer = null;
    let hoveredItem = null;

    function hideNow() {
      clearTimeout(showTimer);
      clearTimeout(hideTimer);
      showTimer = null;
      hideTimer = null;
      hoveredItem = null;
      pop.hidden = true;
    }

    function scheduleHide() {
      clearTimeout(showTimer);
      clearTimeout(hideTimer);
      showTimer = null;
      hideTimer = setTimeout(() => {
        hideTimer = null;
        hoveredItem = null;
        pop.hidden = true;
      }, 200);
    }

    function positionClamped(anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 8;
      pop.style.maxHeight = `${Math.max(120, Math.min(Math.round(vh * 0.6), vh - margin * 2))}px`;
      pop.style.left = `${Math.min(12, Math.max(6, Math.round(vw * 0.03)))}px`;
      pop.style.right = `${Math.min(12, Math.max(6, Math.round(vw * 0.03)))}px`;
      pop.style.visibility = 'hidden';
      pop.hidden = false;
      const popH = pop.offsetHeight || 160;
      const spaceBelow = vh - rect.bottom - margin;
      const spaceAbove = rect.top - margin;
      let top = rect.bottom + 6;
      if (popH + 6 > spaceBelow && spaceAbove > spaceBelow) top = rect.top - 6 - popH;
      top = Math.max(margin, Math.min(top, vh - popH - margin));
      pop.style.top = `${Math.round(top)}px`;
      pop.style.visibility = 'visible';
    }

    listEl.addEventListener('mouseover', (e) => {
      if (listEl.querySelector('.kickoff-title-edit')) { hideNow(); return; }
      const item = e.target.closest('.kickoff-item');
      if (!item) return;
      clearTimeout(hideTimer);
      hideTimer = null;
      if (item === hoveredItem && (showTimer !== null || !pop.hidden)) return;
      hoveredItem = item;
      clearTimeout(showTimer);
      const kid = item.dataset.kid;
      showTimer = setTimeout(() => {
        showTimer = null;
        if (hoveredItem !== item || !item.isConnected) return;
        const mode = state.kickoffModes.find((m) => m.id === kid);
        if (!mode) return;
        const pv = getModePreviewData(mode);
        const bodyHtml = pv.type === 'list'
          ? `<ol class="deep-brief-preview-list">${pv.lines.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>`
          : `<pre class="deep-brief-preview-text">${esc(pv.text)}</pre>`;
        pop.innerHTML =
          `<div class="deep-brief-preview-head">` +
            `<span>${esc(pv.header)}</span>` +
            `<span>${mode.kind === 'custom' ? '自定义' : (mode.enabled ? '已开启' : '未开启')}</span>` +
          `</div>` +
          bodyHtml;
        positionClamped(item);
      }, 1200);
    });

    listEl.addEventListener('mouseout', (e) => {
      if (!hoveredItem) return;
      const related = e.relatedTarget;
      if (related && (hoveredItem.contains(related) || pop.contains(related))) return;
      scheduleHide();
    });
    listEl.addEventListener('click', (e) => {
      if (e.target.closest('.switch') || e.target.closest('[data-kact]')) hideNow();
    });
    listEl.addEventListener('dblclick', hideNow, true);
    pop.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    pop.addEventListener('mouseleave', scheduleHide);
    window.addEventListener('scroll', hideNow, true);
  })();

  /* ==================== Tab 2: Skill 管家 ==================== */

  function syncCheckBtnState(scan) {
    const btn = $('checkUpdBtn');
    if (!btn) return;
    const updates = scan && Array.isArray(scan.skillUpdates) ? scan.skillUpdates.filter((s) => s.hasUpdate) : [];
    const lbl = btn.querySelector('.btn-label');
    btn.classList.remove('state-update', 'state-ok', 'state-danger');
    if (updates.length > 0) {
      btn.dataset.updReady = '1';
      btn.dataset.origLabel = `更新全部 Skill (${updates.length})`;
      if (lbl) lbl.textContent = btn.dataset.origLabel;
      btn.classList.add('state-update');
      btn.title = `发现 ${updates.length} 个 GitHub Skill 有新版，点击一键更新`;
    } else {
      delete btn.dataset.updReady;
      btn.dataset.origLabel = '检查 Skill 更新';
      if (lbl) lbl.textContent = '检查 Skill 更新';
      btn.title = '扫描 GitHub 来源 Skill 是否有远端新版本';
    }
  }

  function renderStore(scan) {
    const listEl = $('storeList');
    if (!listEl) return;
    const catalog = scan && Array.isArray(scan.skillsCatalog) ? scan.skillsCatalog : [];
    const targets = scan && Array.isArray(scan.syncedAgentNames) ? scan.syncedAgentNames : [];
    const newAgents = scan && Array.isArray(scan.newAgentsDetected) ? scan.newAgentsDetected : [];
    const fullMask = (1 << targets.length) - 1;
    const isMissing = (x) => targets.length > 0 && typeof x.covMask === 'number' && x.covMask !== fullMask;
    const missingCnt = catalog.filter(isMissing).length;
    const updateCnt = catalog.filter((x) => x.status === 'update_available').length;

    const badge = $('skillsBadge');
    if (badge) {
      if (state.seenSkillsTab || state.activeTab === 'skills') {
        badge.hidden = true;
      } else if (newAgents.length > 0) {
        badge.textContent = '新端';
        badge.hidden = false;
      } else if (updateCnt > 0) {
        badge.textContent = `更新 ${updateCnt}`;
        badge.hidden = false;
      } else if (missingCnt > 0) {
        badge.textContent = `待补齐 ${missingCnt}`;
        badge.hidden = false;
      } else {
        badge.hidden = true;
      }
    }

    const allNames = scan && Array.isArray(scan.allDetectedNames) && scan.allDetectedNames.length ? scan.allDetectedNames : targets;
    const disabled = scan && Array.isArray(scan.disabledTargets) ? scan.disabledTargets : [];
    $('radarTitle').textContent = `已适配本机 Agent（${targets.length}/${allNames.length} 端 · 点击开关）`;
    $('radarPills').innerHTML = allNames
      .map((t) => {
        const isOff = disabled.includes(t);
        return `<button type="button" class="radar-pill${isOff ? ' off' : ''}" data-toggle-target="${esc(t)}" title="${isOff ? '点击重新启用同步' : '点击可屏蔽该目录'}">${isOff ? '× ' : '✓ '}${esc(t)}</button>`;
      })
      .join('');

    const notice = $('newAgentNotice');
    if (newAgents.length > 0) {
      notice.textContent = `检测到新安装的 Agent：${newAgents.join('、')}，建议点击下方一键补齐全部 Skill。`;
      notice.hidden = false;
    } else {
      notice.hidden = true;
    }

    if (missingCnt > 0) {
      $('missingSummary').textContent = `发现 ${missingCnt} 个 Skill 存在 Agent 目录遗漏`;
      $('syncAllRow').hidden = false;
    } else {
      $('syncAllRow').hidden = true;
    }

    if (disabled.length > 0) {
      $('pruneSummary').textContent = `已屏蔽 ${disabled.join('、')}，可一键清理冗余副本`;
      $('pruneRow').hidden = false;
    } else {
      $('pruneRow').hidden = true;
    }

    const staleCnt = catalog.filter((x) => !x.protected && typeof x.daysAgo === 'number' && x.daysAgo >= 14).length;
    const userCnt = catalog.filter((x) => x.originTag === 'user' && x.sourceType !== 'github').length;
    const builtinCnt = catalog.filter((x) => x.protected).length;
    const githubCnt = catalog.filter((x) => x.sourceType === 'github').length;
    $('sfAll').textContent = String(catalog.length);
    $('sfUpd').textContent = String(updateCnt);
    $('sfUser').textContent = String(userCnt);
    $('sfBuiltin').textContent = String(builtinCnt);
    $('sfStale').textContent = String(staleCnt);
    $('sfMissing').textContent = String(missingCnt);
    $('cntGithub').textContent = String(githubCnt);

    const kw = state.skillQuery.trim().toLowerCase();
    const filtered = catalog.filter((it) => {
      if (state.skillFilter === 'updatable' && it.status !== 'update_available') return false;
      if (state.skillFilter === 'user' && (it.originTag !== 'user' || it.sourceType === 'github')) return false;
      if (state.skillFilter === 'builtin' && !it.protected) return false;
      if (state.skillFilter === 'missing' && !isMissing(it)) return false;
      if (state.skillFilter === 'stale' && (it.protected || typeof it.daysAgo !== 'number' || it.daysAgo < 14)) return false;
      if (state.skillFilter === 'github' && it.sourceType !== 'github') return false;
      if (!kw) return true;
      return `${it.slug} ${it.title} ${it.desc || ''}`.toLowerCase().includes(kw);
    });

    if (state.skillFilter === 'stale') {
      filtered.sort((a, b) => (b.daysAgo || 0) - (a.daysAgo || 0));
    } else {
      filtered.sort((a, b) => {
        const ua = a.status === 'update_available' ? 0 : 1;
        const ub = b.status === 'update_available' ? 0 : 1;
        if (ua !== ub) return ua - ub;
        return String(a.slug || '').localeCompare(String(b.slug || ''), 'en');
      });
    }

    if (!filtered.length) {
      listEl.innerHTML = '<div class="store-empty">当前筛选条件下没有 Skill。</div>';
      return;
    }

    const fmtDaysAgo = (d) => {
      if (typeof d !== 'number' || d < 0) return '';
      if (d === 0) return '<span class="used-tag">今天用过</span>';
      if (d === 1) return '<span class="used-tag">昨天用过</span>';
      if (d >= 14) return `<span class="used-tag stale">${d} 天未用</span>`;
      return `<span class="used-tag">${d} 天前用过</span>`;
    };

    const renderOriginBadge = (it) => {
      if (it.originTag === 'orca-builtin') return '<span class="src-tag orca-b" title="Orca 内置 Skill，不可删除">Orca 内置</span>';
      if (it.originTag === 'codex-builtin') return '<span class="src-tag codex-b" title="Codex 内置只读 Skill">Codex 内置</span>';
      if (it.originTag === 'antigravity-builtin') return '<span class="src-tag agy-b" title="Antigravity 内置只读 Skill">Antigravity 内置</span>';
      if (it.originTag === 'app-builtin') return '<span class="src-tag builtin" title="软件内置 Skill">软件内置</span>';
      if (it.sourceType === 'github') return `<span class="src-tag github" title="GitHub 来源：${esc(it.githubRepo || '')}">GitHub</span>`;
      return '<span class="src-tag user" title="本地 / 第三方导入 Skill">第三方</span>';
    };

    listEl.innerHTML = filtered
      .map((it) => {
        const presentIn = [];
        const missingIn = [];
        targets.forEach((n, idx) => {
          if ((it.covMask & (1 << idx)) !== 0) presentIn.push(n);
          else missingIn.push(n);
        });
        const tipHtml =
          `<span class="sync-tip-bubble" role="tooltip">` +
            `<span class="sync-tip-line"><span class="sync-tip-ok">已同步（${presentIn.length}）：</span>${esc(presentIn.join('、') || '无')}</span>` +
            `<span class="sync-tip-line"><span class="sync-tip-miss">待补齐（${missingIn.length}）：</span>${esc(missingIn.join('、') || '无')}</span>` +
          `</span>`;

        const useBtn = `<button type="button" class="btn btn-xs btn-outline" data-orig-label="使用" data-store-act="use" data-slug="${esc(it.slug)}" title="复制调用提示词"><span class="btn-label">使用</span></button>`;
        const delBtn = it.protected
          ? ''
          : `<button type="button" class="btn btn-xs btn-ghost" data-orig-label="卸载" data-store-act="remove" data-slug="${esc(it.slug)}"><span class="btn-label">卸载</span></button>`;

        let opsHtml = '';
        if (it.status === 'update_available' && it.githubRepo) {
          opsHtml =
            useBtn +
            `<button type="button" class="btn btn-xs btn-primary" data-orig-label="更新到本地" data-store-act="update" data-slug="${esc(it.slug)}" data-github-repo="${esc(it.githubRepo)}" data-remote-sha="${esc(it.remoteSha || '')}"><span class="btn-label">更新到本地</span></button>` +
            delBtn;
        } else if (it.status === 'missing_targets') {
          opsHtml =
            useBtn +
            `<span class="sync-tip-wrap">` +
              `<button type="button" class="btn btn-xs btn-primary" data-orig-label="补齐 (${presentIn.length}/${targets.length})" data-store-act="sync" data-slug="${esc(it.slug)}"><span class="btn-label">补齐 (${presentIn.length}/${targets.length})</span></button>` +
              tipHtml +
            `</span>` +
            delBtn;
        } else if (it.originTag === 'codex-builtin' || it.originTag === 'antigravity-builtin') {
          opsHtml = useBtn + `<span class="store-done">内置只读</span>`;
        } else {
          opsHtml = useBtn + `<span class="store-done">已全端同步 ✓</span>` + delBtn;
        }

        const metaParts = [];
        if (it.title !== it.slug) metaParts.push(esc(it.slug));
        if (it.sourceType === 'github' && it.githubRepo) {
          const shaText = it.status === 'update_available' && it.localSha && it.remoteSha
            ? ` (${it.localSha} → ${it.remoteSha})`
            : it.localSha ? ` (${it.localSha})` : '';
          metaParts.push(`<a class="gh-repo-link" href="https://github.com/${esc(it.githubRepo)}" target="_blank" rel="noopener noreferrer">${esc(it.githubRepo)} ↗</a>${esc(shaText)}`);
        }
        const usedHtml = fmtDaysAgo(it.daysAgo);
        if (usedHtml) metaParts.push(usedHtml);

        return (
          `<article class="store-card">` +
            `<div class="store-top">` +
              `<div class="store-info">` +
                `<div class="store-title-row"><span class="store-name">${esc(it.title)}</span>${renderOriginBadge(it)}</div>` +
                (metaParts.length ? `<span class="store-meta">${metaParts.join(' · ')}</span>` : '') +
              `</div>` +
              `<div class="store-ops">${opsHtml}</div>` +
            `</div>` +
            (it.desc ? `<p class="store-desc" title="${esc(it.desc)}">${esc(it.desc)}</p>` : '') +
          `</article>`
        );
      })
      .join('');
  }

  function renderSkillsScan(scan) {
    state.lastScan = scan;
    if (scan && scan.localVersion && $('verLabel')) {
      $('verLabel').textContent = `v${scan.localVersion}`;
    }
    renderStore(scan);
    syncCheckBtnState(scan);
  }

  async function refreshSkillsScan() {
    const scan = await orcaApi.plugin.request('skills.scan');
    renderSkillsScan(scan);
    void loadLocalSkillPreviews();
    return scan;
  }

  /* Skill 管家交互事件 */
  $('skillSearch').addEventListener('input', (e) => {
    state.skillQuery = e.target.value || '';
    renderStore(state.lastScan);
  });

  $('skillFilterRow').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sf]');
    if (!b) return;
    state.skillFilter = b.getAttribute('data-sf');
    $('skillFilterRow').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    renderStore(state.lastScan);
  });

  $('radarPills').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-toggle-target]');
    if (!btn) return;
    btn.disabled = true;
    try {
      await orcaApi.plugin.request('skills.toggleTarget', { name: btn.getAttribute('data-toggle-target') });
      await refreshSkillsScan();
    } finally {
      btn.disabled = false;
    }
  });

  $('rescanSkillsBtn').addEventListener('click', async () => {
    const btn = $('rescanSkillsBtn');
    const lbl = btn.querySelector('.btn-label');
    btn.disabled = true;
    if (lbl) lbl.textContent = '扫描中…';
    try {
      await refreshSkillsScan();
      flashButton(btn, '已刷新 ✓', 'state-ok');
    } catch (err) {
      flashButton(btn, '扫描失败', 'state-danger');
      $('storeList').innerHTML = `<div class="store-empty">扫描出错：${esc(err && err.message ? err.message : String(err))}</div>`;
    } finally {
      btn.disabled = false;
    }
  });

  $('syncAllBtn').addEventListener('click', async () => {
    const btn = $('syncAllBtn');
    const lbl = btn.querySelector('.btn-label');
    btn.disabled = true;
    if (lbl) lbl.textContent = '补齐中…';
    try {
      const res = await orcaApi.plugin.request('skills.syncAllMissing');
      if (res && res.ok) {
        flashButton(btn, res.totalMissing === 0 ? '已全端同步 ✓' : `已补齐 ${res.fixedSkills} 项 ✓`, 'state-ok');
        setTimeout(() => { void refreshSkillsScan().catch(() => {}); }, 700);
      } else {
        flashButton(btn, '部分补齐失败', 'state-danger');
        if (res && res.error) $('missingSummary').textContent = res.error;
      }
    } catch {
      flashButton(btn, '补齐出错', 'state-danger');
    } finally {
      btn.disabled = false;
    }
  });

  $('pruneBtn').addEventListener('click', async () => {
    const btn = $('pruneBtn');
    if (btn.dataset.confirmPrune !== '1') {
      btn.dataset.confirmPrune = '1';
      flashButton(btn, '再点确认清理', 'state-danger');
      setTimeout(() => { delete btn.dataset.confirmPrune; }, 2500);
      return;
    }
    delete btn.dataset.confirmPrune;
    btn.disabled = true;
    const lbl = btn.querySelector('.btn-label');
    if (lbl) lbl.textContent = '清理中…';
    try {
      const res = await orcaApi.plugin.request('skills.pruneDisabled');
      if (res && res.ok) {
        flashButton(btn, `已清理 ${res.removedCount} 处 ✓`, 'state-ok');
        setTimeout(() => { void refreshSkillsScan().catch(() => {}); }, 700);
      } else {
        flashButton(btn, '清理失败', 'state-danger');
      }
    } finally {
      btn.disabled = false;
    }
  });

  async function runUrlImport() {
    const inp = $('ghImportInput');
    const btn = $('ghImportBtn');
    if (!inp || !btn || btn.disabled) return;
    const url = inp.value.trim();
    if (!url) {
      flashButton(btn, '请粘贴链接', 'state-danger');
      inp.focus();
      return;
    }
    btn.disabled = true;
    inp.disabled = true;
    const lbl = btn.querySelector('.btn-label');
    if (lbl) lbl.textContent = '导入中…';
    try {
      const res = await orcaApi.plugin.request('skills.importUrl', { url });
      if (res && res.ok) {
        inp.value = '';
        const cnt = Array.isArray(res.imported) ? res.imported.length : 0;
        await refreshSkillsScan().catch(() => {});
        flashButton(btn, `已导入 ${cnt} 项 ✓`, 'state-ok');
      } else {
        const msg = res && res.error ? String(res.error) : '导入失败';
        btn.title = msg;
        flashButton(btn, msg.length > 14 ? '导入失败' : msg, 'state-danger');
      }
    } catch {
      flashButton(btn, '导入失败', 'state-danger');
    } finally {
      btn.disabled = false;
      inp.disabled = false;
    }
  }

  $('ghImportBtn').addEventListener('click', runUrlImport);
  $('ghImportInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void runUrlImport();
    }
  });

  /* 拖拽 SKILL.md / .zip 到导入框一键全端安装 */
  (function initSkillFileDrop() {
    const row = $('ghImportRow');
    const btn = $('ghImportBtn');
    if (!row || !btn) return;
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      row.style.outline = '2px dashed var(--acc)';
      row.style.outlineOffset = '2px';
    });
    row.addEventListener('dragleave', () => { row.style.outline = ''; });
    row.addEventListener('drop', async (e) => {
      e.preventDefault();
      row.style.outline = '';
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      const lower = f.name.toLowerCase();
      if (!lower.endsWith('.md') && !lower.endsWith('.zip')) {
        flashButton(btn, '仅支持.md/.zip', 'state-danger');
        return;
      }
      btn.disabled = true;
      const lbl = btn.querySelector('.btn-label');
      if (lbl) lbl.textContent = '导入中…';
      try {
        let payload;
        if (lower.endsWith('.md')) {
          payload = { fileName: f.name, text: await f.text() };
        } else {
          const buf = new Uint8Array(await f.arrayBuffer());
          let bin = '';
          for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
          payload = { fileName: f.name, contentBase64: btoa(bin) };
        }
        const res = await orcaApi.plugin.request('skills.importFile', payload);
        if (res && res.ok) {
          await refreshSkillsScan().catch(() => {});
          flashButton(btn, `已导入 ${(res.imported || []).length} 项 ✓`, 'state-ok');
        } else {
          const msg = res && res.error ? String(res.error) : '导入失败';
          btn.title = msg;
          flashButton(btn, msg.length > 12 ? '导入失败' : msg, 'state-danger');
        }
      } catch {
        flashButton(btn, '导入失败', 'state-danger');
      } finally {
        btn.disabled = false;
      }
    });
  })();

  $('storeList').addEventListener('click', async (e) => {
    const ghLink = e.target.closest('a.gh-repo-link');
    if (ghLink) {
      e.preventDefault();
      const url = ghLink.getAttribute('href') || '';
      if (url) orcaApi.plugin.request('shell.openUrl', { url }).catch(() => {});
      return;
    }
    const btn = e.target.closest('button[data-store-act]');
    if (!btn) return;
    const act = btn.getAttribute('data-store-act');
    const slug = btn.getAttribute('data-slug');
    if (act === 'use' && slug) {
      const ok = await copyText(`请先读取并严格遵循 $${slug} 技能规范，帮我处理以下任务：`);
      flashButton(btn, ok ? '已复制 ✓' : '复制失败', ok ? 'state-ok' : 'state-danger');
      return;
    }
    if (act === 'remove') {
      if (btn.dataset.confirmDel !== '1') {
        btn.dataset.confirmDel = '1';
        flashButton(btn, '再点确认卸载', 'state-danger');
        setTimeout(() => { delete btn.dataset.confirmDel; }, 2200);
        return;
      }
      delete btn.dataset.confirmDel;
    }
    btn.disabled = true;
    const lbl = btn.querySelector('.btn-label');
    if (lbl) lbl.textContent = act === 'remove' ? '卸载中…' : act === 'sync' ? '补齐中…' : '更新中…';
    try {
      if (act === 'remove') {
        const res = await orcaApi.plugin.request('skills.remove', { slug });
        if (res && res.ok) await refreshSkillsScan().catch(() => {});
        else flashButton(btn, '卸载失败', 'state-danger');
      } else if (act === 'sync') {
        const res = await orcaApi.plugin.request('skills.syncOne', { slug });
        if (res && res.ok) {
          flashButton(btn, '已补齐 ✓', 'state-ok');
          setTimeout(() => { void refreshSkillsScan().catch(() => {}); }, 600);
        } else {
          flashButton(btn, '补齐失败', 'state-danger');
        }
      } else if (act === 'update') {
        const githubRepo = btn.getAttribute('data-github-repo') || '';
        const remoteSha = btn.getAttribute('data-remote-sha') || '';
        const res = await orcaApi.plugin.request('skills.applyUpdate', { slug, githubRepo, remoteSha });
        if (res && res.ok) {
          flashButton(btn, '已更新 ✓', 'state-ok');
          setTimeout(() => { void refreshSkillsScan().catch(() => {}); }, 700);
        } else {
          btn.title = (res && res.error) || '更新失败';
          flashButton(btn, '更新失败', 'state-danger');
        }
      }
    } finally {
      btn.disabled = false;
    }
  });

  /* 页脚检查 / 批量更新 GitHub Skill */
  $('checkUpdBtn').addEventListener('click', async () => {
    const btn = $('checkUpdBtn');
    const lbl = btn.querySelector('.btn-label');
    if (btn.dataset.updReady === '1') {
      const list = (state.lastScan?.skillUpdates || []).filter((s) => s.hasUpdate && s.githubRepo);
      if (!list.length) {
        syncCheckBtnState(null);
        return;
      }
      btn.disabled = true;
      if (lbl) lbl.textContent = '更新中…';
      let fail = 0;
      try {
        for (const s of list) {
          const res = await orcaApi.plugin.request('skills.applyUpdate', {
            slug: s.slug,
            githubRepo: s.githubRepo,
            remoteSha: s.remoteSha || ''
          });
          if (!res || !res.ok) fail++;
        }
        await refreshSkillsScan().catch(() => {});
        flashButton(btn, fail ? `部分失败 (${fail})` : '全部已是最新 ✓', fail ? 'state-danger' : 'state-ok');
      } catch {
        flashButton(btn, '更新失败', 'state-danger');
      } finally {
        btn.disabled = false;
      }
      return;
    }

    btn.disabled = true;
    if (lbl) lbl.textContent = '检查中…';
    try {
      const scan = await refreshSkillsScan();
      const cnt = (scan?.skillUpdates || []).filter((s) => s.hasUpdate).length;
      if (cnt === 0) flashButton(btn, '已是最新 ✓', 'state-ok');
    } catch {
      flashButton(btn, '检查失败', 'state-danger');
    } finally {
      btn.disabled = false;
    }
  });

  /* ==================== Tab 3: 规则库 ==================== */

  function saveRules(rules) {
    state.rules = Array.isArray(rules) ? rules : [];
    writeCache(RULES_CACHE_KEY, state.rules);
    if (orcaApi && orcaApi.plugin) {
      orcaApi.plugin.request('rules.save', { rules: state.rules }).catch(() => {});
    }
  }

  function renderRules() {
    const listEl = $('ruleList');
    const emptyEl = $('ruleEmptyTip');
    if (!listEl || !emptyEl) return;
    const filtered = state.ruleFilter === 'all'
      ? state.rules
      : state.rules.filter((r) => r.scope === state.ruleFilter);
    emptyEl.hidden = filtered.length > 0;
    listEl.innerHTML = filtered
      .map((rule) => {
        const scopeLabel = rule.scope === 'global' ? '总规则' : '项目规则';
        const scopeCls = rule.scope === 'global' ? 'scope-global' : 'scope-project';
        const preview = String(rule.content || '').replace(/\s+/g, ' ').trim().slice(0, 160);
        const titleTip = `${rule.name || '未命名规则'}${rule.folder ? ' · ' + rule.folder : ''}\n${preview || '（空内容）'}`;
        return (
          `<div class="rule-card-compact" title="${esc(titleTip)}">` +
            `<div class="rule-card-info">` +
              `<div class="rule-card-top">` +
                `<span class="rule-scope-badge ${scopeCls}">${scopeLabel}</span>` +
                `<span class="rule-card-name">${esc(rule.name || '未命名规则')}</span>` +
              `</div>` +
              (rule.folder ? `<div class="rule-card-folder">${esc(rule.folder)}</div>` : '') +
            `</div>` +
            `<div class="rule-card-actions">` +
              `<button type="button" class="btn btn-xs btn-sky" data-rule-act="copy" data-rule-id="${esc(rule.id)}" title="复制规则全文"><span class="btn-label">复制</span></button>` +
              `<button type="button" class="btn btn-xs btn-ghost" data-rule-act="edit" data-rule-id="${esc(rule.id)}"><span class="btn-label">编辑</span></button>` +
              `<button type="button" class="btn btn-xs btn-ghost" data-rule-act="del" data-rule-id="${esc(rule.id)}"><span class="btn-label">删</span></button>` +
              `<label class="switch" title="开启后随「开局通用提示词」一并复制">` +
                `<input type="checkbox" data-rule-act="toggle" data-rule-id="${esc(rule.id)}" ${rule.enabled ? 'checked' : ''}>` +
                `<span class="switch-track"></span>` +
              `</label>` +
            `</div>` +
          `</div>`
        );
      })
      .join('');
  }

  function openRuleModal(rule) {
    state.editingRuleId = rule ? rule.id : null;
    $('ruleModalTitle').textContent = rule ? '编辑规则' : '新建规则';
    $('ruleNameInput').value = rule ? (rule.name || '') : '';
    $('ruleScopeSelect').value = rule ? (rule.scope || 'project') : 'project';
    $('ruleFolderInput').value = rule ? (rule.folder || '') : '';
    $('ruleContentInput').value = rule ? (rule.content || '') : '';
    $('ruleModalBackdrop').hidden = false;
    $('ruleNameInput').focus();
  }

  function closeRuleModal() {
    $('ruleModalBackdrop').hidden = true;
    state.editingRuleId = null;
  }

  async function importRuleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => /\.(md|markdown|txt)$/i.test(f.name || ''));
    if (!files.length) return;
    const next = [...state.rules];
    for (const file of files) {
      const content = await file.text();
      const baseName = file.name.replace(/\.(md|markdown|txt)$/i, '');
      const existing = next.find((r) => r && r.name === baseName);
      if (existing) {
        existing.content = content;
        existing.updatedAt = Date.now();
      } else {
        const isGlobal = /总规则|全局|多Agent协作/i.test(baseName);
        next.unshift({
          id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: baseName,
          scope: isGlobal ? 'global' : 'project',
          folder: '',
          content,
          enabled: true,
          updatedAt: Date.now()
        });
      }
    }
    saveRules(next);
    renderRules();
  }

  $('addRuleBtn').addEventListener('click', () => openRuleModal(null));
  $('importRuleBtn').addEventListener('click', () => $('ruleFileInput').click());
  $('ruleFileInput').addEventListener('change', async (e) => {
    await importRuleFiles(e.target.files);
    e.target.value = '';
  });

  const dz = $('ruleDropZone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'));
  dz.addEventListener('drop', async (e) => {
    e.preventDefault();
    dz.classList.remove('is-dragover');
    await importRuleFiles(e.dataTransfer && e.dataTransfer.files);
  });

  document.querySelectorAll('.rule-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.ruleFilter = btn.getAttribute('data-rule-filter') || 'all';
      document.querySelectorAll('.rule-filter-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderRules();
    });
  });

  $('ruleList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-rule-act]');
    if (!btn) return;
    const act = btn.getAttribute('data-rule-act');
    const id = btn.getAttribute('data-rule-id');
    const idx = state.rules.findIndex((r) => r.id === id);
    if (idx < 0) return;
    if (act === 'copy') {
      const ok = await copyText(state.rules[idx].content || '');
      flashButton(btn, ok ? '已复制 ✓' : '失败', ok ? 'state-ok' : 'state-danger');
    } else if (act === 'edit') {
      openRuleModal(state.rules[idx]);
    } else if (act === 'del') {
      if (btn.dataset.confirm !== '1') {
        btn.dataset.confirm = '1';
        flashButton(btn, '再点确认', 'state-danger');
        setTimeout(() => { delete btn.dataset.confirm; }, 2200);
        return;
      }
      const next = state.rules.filter((r) => r.id !== id);
      saveRules(next);
      renderRules();
    }
  });

  $('ruleList').addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-rule-act="toggle"]');
    if (!inp) return;
    const id = inp.getAttribute('data-rule-id');
    const next = state.rules.map((r) => (r.id === id ? { ...r, enabled: Boolean(inp.checked) } : r));
    saveRules(next);
  });

  $('ruleModalClose').addEventListener('click', closeRuleModal);
  $('ruleModalCancel').addEventListener('click', closeRuleModal);
  $('ruleModalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('ruleModalBackdrop')) closeRuleModal();
  });

  $('ruleModalSave').addEventListener('click', () => {
    const name = ($('ruleNameInput').value || '').trim() || '未命名规则';
    const scope = $('ruleScopeSelect').value === 'global' ? 'global' : 'project';
    const folder = ($('ruleFolderInput').value || '').trim();
    const content = $('ruleContentInput').value || '';
    const next = [...state.rules];
    if (state.editingRuleId) {
      const target = next.find((r) => r.id === state.editingRuleId);
      if (target) {
        target.name = name;
        target.scope = scope;
        target.folder = folder;
        target.content = content;
        target.updatedAt = Date.now();
      }
    } else {
      next.unshift({
        id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        scope,
        folder,
        content,
        enabled: true,
        updatedAt: Date.now()
      });
    }
    saveRules(next);
    closeRuleModal();
    renderRules();
  });

  async function loadMdIntoModal(file) {
    if (!file) return;
    const text = await file.text();
    $('ruleContentInput').value = text;
    if (!$('ruleNameInput').value.trim()) {
      $('ruleNameInput').value = String(file.name || '').replace(/\.(md|markdown|txt)$/i, '').trim();
    }
  }
  $('ruleModalImportBtn').addEventListener('click', () => $('ruleModalFileInput').click());
  $('ruleModalFileInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) await loadMdIntoModal(f);
    e.target.value = '';
  });

  const modalCardEl = document.querySelector('#ruleModalBackdrop .rule-modal-card');
  if (modalCardEl) {
    ['dragenter', 'dragover'].forEach((ev) => {
      modalCardEl.addEventListener(ev, (e) => {
        e.preventDefault();
        e.stopPropagation();
        modalCardEl.classList.add('rule-modal-drop-active');
      });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      modalCardEl.addEventListener(ev, (e) => {
        e.preventDefault();
        e.stopPropagation();
        modalCardEl.classList.remove('rule-modal-drop-active');
      });
    });
    modalCardEl.addEventListener('drop', async (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) await loadMdIntoModal(f);
    });
  }

  /* ==================== 顶栏标签页切换 ==================== */

  function switchTab(tab) {
    state.activeTab = tab;
    if (tab === 'skills') {
      state.seenSkillsTab = true;
      $('skillsBadge').hidden = true;
    }
    $('paneDispatch').hidden = tab !== 'dispatch';
    $('paneSkills').hidden = tab !== 'skills';
    $('paneRules').hidden = tab !== 'rules';
    document.querySelectorAll('.top-tabs .tab-btn').forEach((b) => {
      const on = b.getAttribute('data-tab') === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  document.querySelector('.top-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    const tab = b.getAttribute('data-tab');
    switchTab(tab);
    if (tab === 'skills' && !state.lastScan) {
      $('rescanSkillsBtn').click();
    }
  });

  /* ==================== 初始化 ==================== */

  async function init() {
    // 1. 先用本地缓存首屏秒开
    const cachedEnv = readCache(CACHE_ENV_KEY);
    if (cachedEnv && typeof cachedEnv === 'object') state.env = cachedEnv;
    const cachedCfg = readCache(CACHE_CFG_KEY);
    if (cachedCfg && Array.isArray(cachedCfg.roles) && cachedCfg.roles.length) {
      applyConfig(cachedCfg);
    }
    const cachedRules = readCache(RULES_CACHE_KEY);
    if (Array.isArray(cachedRules)) {
      state.rules = cachedRules;
      renderRules();
    }

    if (!orcaApi || !orcaApi.plugin) {
      if (!state.roles.length) {
        applyConfig({ roles: buildAdaptivePresets().balanced, presetId: 'balanced', updatedAt: '' });
      }
      return;
    }

    orcaApi.plugin.on('routing.changed', (cfg) => {
      writeCache(CACHE_CFG_KEY, cfg);
      if (!isAutoSaving) applyConfig(cfg);
    });

    // 2. 拉取 Worker 持久化配置与规则
    const cfgPromise = requestWithRetry('routing.get')
      .then((cfg) => {
        if (cfg && Array.isArray(cfg.roles)) {
          writeCache(CACHE_CFG_KEY, cfg);
          if (!state.dirty) applyConfig(cfg);
        }
      })
      .catch(() => {
        if (!state.roles.length) {
          applyConfig({ roles: buildAdaptivePresets().balanced, presetId: 'balanced', updatedAt: '' });
        }
      });

    const rulesPromise = requestWithRetry('rules.load')
      .then((res) => {
        if (res && res.ok && Array.isArray(res.rules)) {
          state.rules = res.rules;
          writeCache(RULES_CACHE_KEY, res.rules);
          renderRules();
        }
      })
      .catch(() => {});

    // 3. 后台探测本机 Agent 与模型
    const envPromise = requestWithRetry('env.detect')
      .then((env) => {
        if (env && typeof env === 'object') {
          state.env = env;
          writeCache(CACHE_ENV_KEY, env);
          if (state.roles.length) renderAll();
        }
      })
      .catch(() => {});

    await cfgPromise;
    void rulesPromise;
    void envPromise;
    void loadLocalSkillPreviews();

    // 4. 后台扫描 Skill 目录与 GitHub 更新
    requestWithRetry('skills.scan')
      .then((scan) => renderSkillsScan(scan))
      .catch((err) => {
        $('storeList').innerHTML = `<div class="store-empty">初始扫描失败：${esc(err && err.message ? err.message : String(err))}</div>`;
      });
  }

  void init();
})();
