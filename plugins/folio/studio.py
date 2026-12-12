"""Local live reading companion for Codex Desktop."""
import json
import os
import sys
from html import escape
from pathlib import Path

import bleach
import markdown
from PyQt5 import QtCore, QtGui, QtWidgets as W

HOME = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex"))
TOOLS = {"CommandExecution": "运行命令", "FileChange": "文件改动", "McpToolCall": "调用工具",
         "Reasoning": "思考阶段", "WebSearch": "检索网页", "Extension": "扩展操作"}


def body(text):
    markup = markdown.markdown(text, extensions=["fenced_code", "tables"])
    return bleach.clean(markup, tags=["p", "br", "em", "strong", "ul", "ol", "li",
        "code", "pre", "blockquote", "h1", "h2", "h3", "h4", "hr", "table", "thead",
        "tbody", "tr", "th", "td"], attributes={}, strip=True)


class Transcript:
    def __init__(self, path):
        self.path = path
        self.offset = 0
        self.rows = []
        self.model = ""
        self.state = ""
        self.steps = 0
        self.duration = ""

    def poll(self):
        before = (len(self.rows), self.steps, self.state, self.model)
        with self.path.open("rb") as stream:
            stream.seek(self.offset)
            for line in stream:
                if not line.endswith(b"\n"):
                    break
                self.offset = stream.tell()
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                x = event.get("payload") or {}
                if event["type"] == "turn_context":
                    self.model = x.get("model", "")
                if event["type"] != "event_msg":
                    continue
                kind = x.get("type")
                if kind in ("task_started", "task_complete", "turn_aborted"):
                    self.state = {"task_started":"执行中", "task_complete":"已完成", "turn_aborted":"已停止"}[kind]
                    duration = x.get("duration_ms")
                    self.duration = f" · {round(duration / 1000)} 秒" if isinstance(duration, (float, int)) else ""
                if kind != "item_completed":
                    continue
                item = x.get("item", {})
                name = item.get("type")
                if name in ("UserMessage", "AgentMessage"):
                    text = "\n".join(c.get("text","") for c in item.get("content",[]) if c.get("type","").lower()=="text")
                    if name == "UserMessage" and ("<environment_context>" in text or text.startswith("# AGENTS.md instructions")):
                        continue
                    if "\n## My request:" in text:
                        text = text.split("\n## My request:",1)[1].strip()
                    if text:
                        self.rows.append(("user" if name=="UserMessage" else "agent", body(text)))
                elif name in TOOLS:
                    label = TOOLS[name]
                    if name == "FileChange":
                        changes = item.get("changes", {})
                        paths = changes.keys() if isinstance(changes,dict) else [c.get("path","") for c in changes if isinstance(c,dict)]
                        label += "　" + "、".join(Path(p).name for p in paths if p)
                    if name == "McpToolCall":
                        label += "　" + str(item.get("tool",""))
                    if name == "CommandExecution":
                        code = item.get("exit_code")
                        if code is not None:
                            label += f"　退出码 {code}"
                    if not self.rows or self.rows[-1][0] != "steps":
                        self.rows.append(("steps", []))
                    self.rows[-1][1].append(escape(label))
                    self.steps += 1
        return before != (len(self.rows), self.steps, self.state, self.model)


class Reader(W.QSplitter):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("Folio Studio · 会话阅读")
        self.resize(1040, 760)
        self.list = W.QListWidget()
        self.list.setMaximumWidth(270)
        self.list.setMinimumWidth(155)
        side = W.QWidget()
        left = W.QVBoxLayout(side)
        left.addWidget(W.QLabel("Folio Studio"))
        self.search = W.QLineEdit(placeholderText="搜索会话")
        left.addWidget(self.search)
        left.addWidget(self.list)
        self.addWidget(side)
        pane = W.QWidget()
        layout = W.QVBoxLayout(pane)
        self.heading = W.QLabel()
        layout.addWidget(self.heading)
        self.page = W.QTextBrowser()
        self.page.setOpenLinks(False)
        self.page.document().setDocumentMargin(30)
        layout.addWidget(self.page)
        self.status = W.QLabel()
        footer = W.QHBoxLayout()
        footer.addWidget(self.status, 1)
        resume = W.QPushButton("回到 Codex 继续对话 ↗")
        resume.clicked.connect(self.resume)
        footer.addWidget(resume)
        layout.addLayout(footer)
        self.addWidget(pane)
        self.setSizes([240,800])
        self.setStyleSheet("QWidget{background:#fafafa;color:#191919;font:10pt 'Anthropic Sans Desktop'} QTextBrowser{background:#ffffff;border:1px solid #e6e1da;border-radius:12px} QListWidget{border:0} QListWidget::item{padding:8px} QListWidget::item:selected{background:#e1e1e1;color:#332c27} QLineEdit{padding:7px;border:1px solid #d9d1c8;border-radius:6px}")
        self.reader = None
        self.expanded = set()
        self.page.anchorClicked.connect(self.toggle)
        self.list.currentItemChanged.connect(self.select)
        self.search.textChanged.connect(self.filter)
        names = {}
        index = HOME / "session_index.jsonl"
        if index.exists():
            for line in index.read_bytes().splitlines():
                try:
                    row=json.loads(line)
                    names[row["id"]]=row.get("thread_name") or row["id"]
                except (KeyError, ValueError):
                    continue
        paths = sorted((HOME/"sessions").glob("*/*/*/rollout-*.jsonl"), key=lambda p:p.stat().st_mtime, reverse=True)
        current = os.environ.get("CODEX_THREAD_ID")
        selected = 0
        for n,path in enumerate(paths):
            ident = path.stem[-36:]
            entry = W.QListWidgetItem(names.get(ident,path.stem[8:27]))
            entry.setData(QtCore.Qt.UserRole,str(path))
            self.list.addItem(entry)
            if ident == current:
                selected = n
        self.list.setCurrentRow(selected)
        self.timer = QtCore.QTimer(self)
        self.timer.timeout.connect(self.refresh)
        self.timer.start(1200)

    def filter(self, query):
        for n in range(self.list.count()):
            item = self.list.item(n)
            item.setHidden(query.casefold() not in item.text().casefold())

    def resume(self):
        if self.reader:
            ident = self.reader.path.stem[-36:]
            if not QtGui.QDesktopServices.openUrl(QtCore.QUrl("codex://threads/" + ident)):
                self.status.setText("系统未能打开 Codex 会话链接")

    def select(self, item, previous):
        if item:
            self.reader = Transcript(Path(item.data(QtCore.Qt.UserRole)))
            self.heading.setTextFormat(QtCore.Qt.PlainText)
            self.heading.setText(item.text())
            self.expanded.clear()
            self.page.clear()
            self.refresh()

    def refresh(self):
        if self.reader and self.reader.path.exists() and self.reader.poll():
            self.render()

    def toggle(self, url):
        if url.scheme()=="step":
            self.expanded.symmetric_difference_update({int(url.path())})
            self.render()

    def render(self):
        scroll = self.page.verticalScrollBar()
        pos = scroll.value()
        end = pos >= scroll.maximum()-4
        parts=[]
        for n,(kind,data) in enumerate(self.reader.rows):
            if kind=="steps":
                parts.append(f'<p><a style="color:#775849" href="step:{n}">{"▾" if n in self.expanded else "▸"}　执行记录 · {len(data)} 步</a></p>')
                if n in self.expanded:
                    parts.append('<ul>'+''.join('<li>'+s+'</li>' for s in data)+'</ul>')
            elif kind=="user":
                parts.append('<table width="100%" bgcolor="#f0ece5" cellpadding="10"><tr><td>'+data+'</td></tr></table>')
            else:
                parts.append('<div style="font-family:Anthropic Serif Desktop,SimSun;font-size:12pt">'+data+'</div>')
        self.page.setHtml(''.join(parts))
        scroll.setValue(scroll.maximum() if end else pos)
        self.status.setText(f'{self.reader.state}{self.reader.duration}　 ·　{self.reader.model}　 ·　{self.reader.steps} 条执行记录')


if __name__=="__main__":
    app=W.QApplication(sys.argv)
    reader=Reader()
    reader.show()
    sys.exit(app.exec_())
