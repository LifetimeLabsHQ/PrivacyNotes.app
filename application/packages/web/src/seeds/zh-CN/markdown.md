---
id: 3d0c
title: Markdown 在这里能做的一切
---

下面的所有内容，都是用这条笔记顶部的工具栏做出来的。不用设置，不用插件。选中一些文字，工具栏就作用于它。点击一个空行，它就开始新的内容。

## 文字

你可以把一个词设为**粗体**、*斜体*，或***两者兼有***。可以给它加删除线，比如~~这一个~~。可以给它加<u>下划线</u>。小字放进<sub>下标</sub>，幂次放进<sup>上标</sup>。

文字可以是<span style="color: #e03131">红色</span>、<span style="color: #1971c2">蓝色</span>、<span style="color: #2f9e44">绿色</span>，或九种颜色中的任意一种。

它可以==用黄色高亮==，也可以<mark style="background-color: rgba(64, 192, 87, 0.35)">用绿色高亮</mark>。

防剧透会把文字藏起来，直到有人点击它：礼物是||一台唱片机||。选中文字，在**插入**菜单中选择**防剧透**，或者在两边各输入两条竖线。

图标或标志可以放在一行文字里，比如 :icon[gift] :icon[coffee] :icon[rocket-launch] 或 :logo[github]。在**插入** > **图标 / 标志 / 表情符号**中挑一个。

**Aa** 按钮可以改变字号和字体。文字可以是<span style="font-size: 0.85em">小号</span>、正常，或<span style="font-size: 1.6em">大号</span>。可以是<span style="font-family: ui-sans-serif, system-ui, sans-serif">无衬线</span>、<span style="font-family: ui-serif, Georgia, Cambria, serif">衬线</span>，或<span style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace">等宽</span>字体。

## 文字放在哪里

<p style="text-align: center;">这一段居中。</p>

<p style="text-align: right;">这一段靠右。</p>

对齐作用于整个段落，而不是单个词。把光标放在段落里，再用对齐按钮。

## 列表

- 一个普通的项目符号
- 再来一个
  - 按 Tab 键让这一行缩进
    - 再缩进一次

1. 有编号的一步
2. 第二步
3. 在任意位置插入一步，编号会自动更正

- [x] 一个你已经勾选的框

- [ ] 复选框

  - [ ] 按 Tab 键缩进一项任务

  - [ ] 勾选这个框，看看动画

- [ ] 按 Shift 加 Tab 键减少缩进

## 表格

| 地区 | 笔记 | 占比 |
| --- | :---: | ---: |
| 欧洲 | 1,204 | 48% |
| 美洲 | 902 | 36% |
| 亚洲 | 401 | 16% |
<!-- table-fill: r0=blue r1c2=green r3c2=red -->

中间一列居中，最后一列右对齐。点击列的边缘并拖动，可以把它拉宽。单元格或整行都可以从表格工具栏选一种颜色。表头单元格里的小箭头会对下面的行排序，再点一次就反向排序。

表格还能算数。在单元格里输入 `=` 来选择一个函数。单元格显示结果，笔记保存公式，所以点击一个结果就能看到它是怎么算出来的。

| 项目 | 数量 | 单价 | 合计 |
| --- | ---: | ---: | ---: |
| 咖啡 | 2 | 3.50 | =B2*C2 |
| 蛋糕 | 1 | 4.20 | =B3*C3 |
|  |  | 总计 | =SUM(D2:D3) |

## 标注

标注是一个带颜色的框，用来放读者不能错过的内容。在空行上输入 `[!` 来挑选一种。

> [!tip]+ 提示
> 点击它的图标可以把它折叠起来。

> [!warning]+ 警告
> 每一种都有自己的颜色和图标。

> [!danger]+ 危险
> 种类有很多。**插入**菜单里列出了全部。

> [!fold]- 折叠
> 没有框，也没有颜色：只是一段不碍事的文字，等你打开再看。

## 引用

> 引用会从页边向内缩进，并在一侧带一条彩色竖线。

## 脚注

脚注把出处或题外话放到一边，不打断正文。[^1] 在一个词后面输入 `[^1]`，或者在**插入**菜单中选择**脚注**。点击那个小数字就能跳到脚注。

## 代码

代码会保留空格，并按语言着色。代码块顶部的名称就是它的语言：点击它可以换一种。

```js
export function seal(note, key) {
  const nonce = randomBytes(24);
  return xchacha20poly1305(key, nonce).encrypt(note);
}
```

```python
def rolling_mean(values, window):
    return [sum(values[i:i + window]) / window
            for i in range(len(values) - window + 1)]
```

较长的代码块打开时是折叠的，免得把笔记的其余部分推得太远。下面的按钮会显示所有行。

```js
const WORDS_PER_MINUTE = 200;

export function readingStats(markdown) {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_~`>|-]/g, ' ');

  const words = text.split(/\s+/).filter(Boolean);
  const headings = markdown.match(/^#{1,6} /gm) ?? [];
  const tasks = markdown.match(/^\s*- \[[ x]\] /gm) ?? [];
  const done = tasks.filter((task) => task.includes('[x]'));

  return {
    words: words.length,
    minutes: Math.max(1, Math.round(words.length / WORDS_PER_MINUTE)),
    headings: headings.length,
    tasks: tasks.length,
    done: done.length,
  };
}

export function summary(stats) {
  const parts = [`${stats.words} words`, `${stats.minutes} min read`];
  if (stats.headings > 0) {
    parts.push(`${stats.headings} sections`);
  }
  if (stats.tasks > 0) {
    parts.push(`${stats.done} of ${stats.tasks} tasks done`);
  }
  return parts.join(' · ');
}

export function isLongRead(stats) {
  return stats.minutes >= 10;
}
```

代码块可以带标题。点击语言名称，选择**添加标题**。标题旁的箭头会把代码块折叠成一行，笔记也会记住。

```bash title="backup.sh" fold
#!/bin/sh
# Copy the notes folder into a dated archive.
tar -czf "notes-$(date +%F).tar.gz" "$HOME/Notes"
```

**复制框**只放一样要复制的东西，比如一个地址或一条命令。它的按钮一键就能全部复制。

```copy
ssh-keygen -t ed25519 -C "laptop"
```

句子里的一小段代码会显示成 `this` 这样。按住 Cmd（Windows 和 Linux 上是 Ctrl）再点击它，就能复制。

## 数学公式

数学公式可以放在句子里，比如 $a^2 + b^2 = c^2$，也可以单独占一行：

$$i\hbar\frac{\partial}{\partial t}\Psi = \hat{H}\Psi$$

## 图片

![樱花后面的富士山。](/onboarding/fuji.webp){width=50 align=center}

把图片拖进笔记，或者粘贴进来。点击一次就能改变它的大小，或者把它移到左边、中间或右边。上面这张是半宽、居中。

## 地图

```map
35.3606, 138.7274
富士山
```

用**插入** > **位置**把一个地点放进笔记。地图来自我们自己的服务器，所以没有地图公司能看到你在看哪里。在其他任何 Markdown App 里，它会显示为坐标和名称。

## 链接

链接有两种，它们故意长得不一样。

- 网页链接会打开一个网站：[privacynotes.app](https://privacynotes.app/cn)
- 网页链接可以带悬停提示。把指针悬停在[这一个](https://privacynotes.app/cn/help "我们的帮助页面")上，稍等一下。
- 笔记链接会打开你的另一条笔记：[[你的笔记如何受到保护]]

两种都有工具栏按钮。链条图标创建网页链接。方括号创建笔记链接：它会列出你的笔记，你挑出想要的那条。输入 `[[` 效果也一样。

笔记链接不一定要显示成笔记的标题。输入标题、一条竖线，再输入你想显示在页面上的文字：[[你的笔记如何受到保护|这几个字]]就会打开那条笔记。

笔记链接还可以在某个标题处打开一条笔记。在标题后面输入 `#`，再挑选标题：[[你的笔记如何受到保护#谁持有你的密钥]]会在密钥那一节打开这条笔记。大纲里标题旁的链接图标可以帮你复制这样的链接。

---

*如果你已经会写 Markdown，直接输入，它会边写边排版。想看任何笔记背后的原始文本，点击这条笔记右下角的**显示 Markdown**。*

[^1]: 这就是脚注。旁边的箭头会带你回到上面。
