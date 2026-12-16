#!/usr/bin/env node
// 仅用于本地端到端测试的 OpenAI 兼容模拟接口（不调用任何真实模型）
import http from 'node:http';

const PORT = Number(process.env.MOCK_AI_PORT || 8799);

function judge(user) {
  const m = user.match(/【学生答案】\n([\s\S]*?)(?:\n\n请按系统要求输出 JSON|$)/);
  const answer = (m ? m[1] : '').trim();
  let verdict = 'correct';
  let score = 92;
  let feedback = '模拟 AI 判题：回答覆盖了核心要点，逻辑与表述清晰，可以判为正确。';
  if (!answer || answer === '（空）' || /WRONG|不会|不知道/.test(answer)) {
    verdict = 'wrong';
    score = 12;
    feedback = '模拟 AI 判题：回答为空或明显偏离题意，缺少关键要点，建议对照参考答案再梳理一遍。';
  } else if (/PARTIAL|部分/.test(answer)) {
    verdict = 'partial';
    score = 58;
    feedback = '模拟 AI 判题：主体方向正确，但漏掉了部分关键要点或边界情况，补充后会更完整。';
  }
  return JSON.stringify({ verdict, score, feedback });
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, mock: 'shifen-ai' }));
  }
  if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'mock endpoint not found' } }));
  }
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    try {
      const body = JSON.parse(raw || '{}');
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const user = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
      let content;
      if (/连接测试|连接成功/.test(user) && user.length < 120) {
        content = '连接成功';
      } else if (/【学生答案】/.test(user) || /阅卷老师/.test(system)) {
        content = judge(user);
      } else if (/【追问】/.test(user)) {
        const asks = user.match(/【追问】\n([\s\S]*?)(?=\n【追问】|$)/g) || [];
        const last = asks.length ? asks[asks.length - 1].replace(/^【追问】\n/, '').trim() : '';
        content =
          '这是模拟 AI 的追问回答。\n\n' +
          `针对你的追问「${last.slice(0, 80)}」：可以回到题目条件，把关键概念和对应步骤再对一遍。` +
          '\n\n（本段由本地模拟 AI 生成，仅用于测试继续提问流程。）';
      } else {
        content =
          '这是一段来自模拟 AI 的讲解。\n\n1. 先确认题目在问什么，再回忆对应的定义或公式。\n2. 把关键条件逐条对应到知识点，注意易混概念之间的边界。\n3. 做完后回看错因：是概念没记住，还是条件和结论对不上。\n\n（本段由本地模拟 AI 生成，仅用于测试讲解流程。）';
      }
      const payload = {
        id: 'mock-' + Date.now(),
        object: 'chat.completion',
        model: body.model || 'mock-ai',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'bad request' } }));
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Mock AI listening on http://127.0.0.1:${PORT}/v1`);
});
