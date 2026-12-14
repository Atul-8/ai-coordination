import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../src/lib.js";

const SAMPLE = `# TODO — 任务清单

## 阶段定义

- s0: 框架与环境
- s1: 核心实现 <!-- plan:docs/plans/PLAN-001-core.md -->

## 任务

- [ ] T-001 [stage:s1] 写解析器 (#12) @session:01a05cc8
- [~] T-002 [stage:s1] 写渲染器
- [x] T-003 [stage:s0] 初始化
`;

const CANCELLED_SAMPLE = `# TODO — 任务清单

## 阶段定义

- s1: 核心实现

## 任务

- [ ] T-001 [stage:s1] 写解析器 (#12) @session:01a05cc8
- [-] T-002 [stage:s1] 试探外部下载器 (#7) @session:deadbeef <!-- cancelled: 用户裁定舍弃 (#1) @session:abc -->
- [x] T-003 [stage:s1] 初始化
`;

function normItem(item) {
	return {
		id: item.id,
		stage: item.stage,
		desc: item.desc,
		done: item.done,
		doing: item.doing,
		cancelled: item.cancelled,
		cancelReason: item.cancelReason ?? null,
		issue: item.issue ?? null,
		session: item.session ?? null,
	};
}

test("parseTodo 解析阶段、任务、issue、session", () => {
	const file = L.parseTodo(SAMPLE);
	assert.equal(file.stages.length, 2);
	assert.deepEqual(file.stages[1], { id: "s1", title: "核心实现", plan: "docs/plans/PLAN-001-core.md", lineIndex: 5 });
	assert.equal(file.items.length, 3);
	const first = file.items[0];
	assert.equal(first.id, "T-001");
	assert.equal(first.stage, "s1");
	assert.equal(first.desc, "写解析器");
	assert.equal(first.issue, 12);
	assert.equal(first.session, "01a05cc8");
	assert.equal(file.items[1].doing, true);
	assert.equal(file.items[2].done, true);
	assert.ok(file.taskSectionStart > 0);
});

test("appendItem / updateItem / setStagePlan 往返序列化", () => {
	const file = L.parseTodo(SAMPLE);
	const id = L.nextItemId(file.items);
	assert.equal(id, "T-004");
	const added = L.appendItem(file, { id, done: false, doing: false, stage: "s1", desc: "新任务" });
	assert.equal(added.lineIndex >= 0, true);
	L.updateItem(file, id, { doing: true });
	L.updateItem(file, "T-001", { issue: 99, session: "deadbeef" });
	L.setStagePlan(file, "s0", "docs/plans/PLAN-002-x.md");
	const text = L.serializeTodo(file);
	const reparsed = L.parseTodo(text);
	const item = reparsed.items.find((candidate) => candidate.id === "T-004");
	assert.equal(item.doing, true);
	const first = reparsed.items.find((candidate) => candidate.id === "T-001");
	assert.equal(first.issue, 99);
	assert.equal(first.session, "deadbeef");
	assert.equal(reparsed.stages.find((stage) => stage.id === "s0").plan, "docs/plans/PLAN-002-x.md");
});

test("stageStats 与 renderBoard", () => {
	const file = L.parseTodo(SAMPLE);
	const stats = L.stageStats(file);
	const s1 = stats.find((stat) => stat.stage?.id === "s1");
	assert.deepEqual({ open: s1.open, doing: s1.doing, done: s1.done }, { open: 1, doing: 1, done: 0 });
	const board = L.renderBoard(file);
	assert.match(board, /\[s1\] s1: 核心实现/);
	assert.match(board, /T-001/);
	assert.doesNotMatch(board, /取消/); // 无取消任务时不刷「取消 0」
});

test("取消态：解析 → 序列化 → 再解析往返一致（原因里的 (#1) / @session 不被误吃）", () => {
	const file = L.parseTodo(CANCELLED_SAMPLE);
	const item = file.items.find((candidate) => candidate.id === "T-002");
	assert.equal(item.cancelled, true);
	assert.equal(item.done, false);
	assert.equal(item.doing, false);
	assert.equal(item.cancelReason, "用户裁定舍弃 (#1) @session:abc");
	assert.equal(item.issue, 7);
	assert.equal(item.session, "deadbeef");
	assert.equal(item.desc, "试探外部下载器");

	const serialized = L.serializeTodo(file);
	const re = L.parseTodo(serialized);
	assert.deepEqual(re.items.map(normItem), file.items.map(normItem));
	assert.match(serialized, /- \[-\] T-002 \[stage:s1\] 试探外部下载器 \(#7\) @session:deadbeef <!-- cancelled: 用户裁定舍弃 \(#1\) @session:abc -->/);

	// 原因里的 -- 必须被中和，否则会提前闭合行尾注释
	const neutral = L.formatItemLine({ id: "T-009", stage: "s1", desc: "x", cancelled: true, cancelReason: "等待 --> 结束" });
	assert.equal((neutral.match(/-->/g) ?? []).length, 1);
	const reparsed = L.parseTodo(`## 任务\n\n${neutral}\n`).items[0];
	assert.equal(reparsed.cancelled, true);
	assert.equal(reparsed.cancelReason, "等待 —> 结束");

	// 无原因的手工取消行：可解析、可序列化，不生成空注释
	const bare = L.parseTodo("## 任务\n\n- [-] T-004 [stage:s1] 手工取消\n").items[0];
	assert.equal(bare.cancelled, true);
	assert.equal(bare.cancelReason, "");
	assert.equal(L.formatItemLine(bare), "- [-] T-004 [stage:s1] 手工取消");
});

test("取消态：stageStats 不计 open、renderBoard 显示 ⊘ 原因并垫底", () => {
	const file = L.parseTodo(CANCELLED_SAMPLE);
	const s1 = L.stageStats(file).find((stat) => stat.stage?.id === "s1");
	assert.deepEqual(
		{ open: s1.open, doing: s1.doing, done: s1.done, cancelled: s1.cancelled },
		{ open: 1, doing: 0, done: 1, cancelled: 1 },
	);
	const board = L.renderBoard(file);
	assert.match(board, /待办 1 \/ 进行 0 \/ 完成 1 \/ 取消 1/);
	assert.match(board, /\[-\] T-002 \[s1\] 试探外部下载器/);
	assert.match(board, /⊘ 用户裁定舍弃 \(#1\) @session:abc/);
	assert.ok(board.indexOf("T-003") < board.indexOf("T-002"), "取消任务必须排在完成之后");
});

test("nextItemId 遇取消行仍取最大编号 +1", () => {
	assert.equal(L.nextItemId([], ["- [-] T-007 [stage:s1] 已取消 <!-- cancelled: 舍弃 -->"]), "T-008");
	assert.equal(L.nextItemId([{ id: "T-002" }], ["- [-] T-005 [stage:s0] 无 stage 的坏行"]), "T-006");
});

test("编号与命名工具", () => {
	assert.equal(L.nextPlanNo(["PLAN-001-a.md", "PLAN-007-b.md", "x.md"]), 8);
	assert.equal(L.nextErrNo(["ERR-001.md", "ERR-010.md"]), 11);
	assert.equal(L.countMetaRules("### META-001 a\n### META-002 b\n"), 2);
	assert.equal(L.lastMetaNo("### META-0007 x\n### META-0012 y"), 12);
	assert.equal(L.shortSessionId("session-d99b3363-11a0-44a0"), "d99b3363");
	assert.equal(L.slugify("实现 解析器/渲染"), "实现-解析器-渲染");
});

test("buildPlanDoc / extractSteps", () => {
	const doc = L.buildPlanDoc({
		planNo: 3,
		stageId: "s1",
		stageTitle: "核心",
		steps: ["第一步", "第二步"],
		notes: "验收：跑测试",
		sessionId: "session-abc",
		date: "2026-01-01",
	});
	assert.match(doc, /^# PLAN-003 核心/m);
	assert.match(doc, /1\. 第一步/);
	assert.match(doc, /验收：跑测试/);
	assert.deepEqual(L.extractSteps("说明\n1. 解析\n2) 渲染\n3、提交"), ["解析", "渲染", "提交"]);
	assert.deepEqual(L.extractSteps("- 甲\n- 乙"), ["甲", "乙"]);
});

test("applyAgentsBlock 幂等与跨宿主升级", () => {
	const block = "# 规范\n内容";
	const created = L.applyAgentsBlock(null, block);
	assert.equal(created.action, "created");
	assert.match(created.content, /eai-workflow:agents:v1 BEGIN/);

	const same = L.applyAgentsBlock(created.content, block);
	assert.equal(same.action, "updated");
	assert.equal(same.content, created.content);

	const foreign = `# 用户内容\n\n${L.AGENTS_MARKERS.pi.begin}\n旧规范\n${L.AGENTS_MARKERS.pi.end}\n\n尾部\n`;
	const upgraded = L.applyAgentsBlock(foreign, block);
	assert.equal(upgraded.action, "upgraded-pi");
	assert.ok(!upgraded.content.includes(L.AGENTS_MARKERS.pi.begin));
	assert.match(upgraded.content, /用户内容/);
	assert.match(upgraded.content, /尾部/);

	const merged = L.applyAgentsBlock("# 用户内容\n", block);
	assert.equal(merged.action, "merged");
	assert.match(merged.content, /# 用户内容/);
});

test("交接卡构建与解析", () => {
	const card = L.buildHandoffCard({
		task: "T-003",
		from: "dsh/abcdef12",
		done: "已完成 X\n证据：commit abc",
		doing: "改到一半",
		blockers: "试过 Y 不行",
		next: "运行 npm test",
		verify: "npm test 全绿",
		time: "2026-01-01 00:00",
	});
	const parsed = L.parseHandoff(card);
	assert.equal(parsed.status, "open");
	assert.equal(parsed.task, "T-003");
	assert.equal(parsed.next, "运行 npm test");
	assert.match(parsed.from, /dsh\/abcdef12/);
});

test("parseRemoteUrl 识别 github / gitee", () => {
	assert.deepEqual(L.parseRemoteUrl("https://github.com/o/r.git"), { host: "github", owner: "o", repo: "r", url: "https://github.com/o/r.git" });
	assert.equal(L.parseRemoteUrl("git@gitee.com:team/proj.git").host, "gitee");
	assert.equal(L.parseRemoteUrl("ssh://git@github.com/o/r.git").repo, "r");
	assert.throws(() => L.parseRemoteUrl("https://gitlab.com/o/r.git"), /仅支持/);
	assert.throws(() => L.parseRemoteUrl("not a url"), /无法从 remote 解析/);
});

test("isInside 边界", () => {
	assert.equal(L.isInside("C:\\work\\proj", "C:\\work\\proj\\a.md"), true);
	assert.equal(L.isInside("C:\\work\\proj", "C:\\work\\proj-other\\a.md"), false);
	assert.equal(L.isInside("C:\\Work\\Proj", "c:\\work\\proj\\a.md"), true);
});