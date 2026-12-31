---
id: 5ec1
title: 你的笔记如何受到保护
---

> [!info]- 每条笔记在存到任何地方之前，就已经在你的设备上加密。
> &nbsp;

![我们正在运行的数据库里的笔记表。每条笔记的正文都是一长串无法读懂的文字。](/onboarding/database.webp)

这是我们在苏黎世正在运行的数据库，不是示意图。无论你在下面选哪个选项，你的笔记都会进入 `ciphertext` 这一列。旁边我们只保留维持服务运行所需的内容：你的公钥、数据大小、时间戳，以及 Google、Apple 或 GitHub 登录背后的邮箱地址。

## 你写一条笔记时会发生什么

1. 你的恢复助记词会变成一把密钥。这一步在你的设备上完成。
2. 笔记用这把密钥在你的设备上加密。它就以这个样子保存在你自己的磁盘上，也以这个样子传到我们这里。
3. 我们收到加密后的笔记并存储起来。上面的截图就是它的样子。
4. 任何拥有相同助记词的设备都能生成同一把密钥，打开这条笔记。

## 谁持有你的密钥

每个选项都会在你的设备上加密你的笔记。区别只在于助记词放在哪里。

| 选项 | 助记词放在哪里 | 你能得到什么 |
| --- | --- | --- |
| **登录，密钥由我们保管** | 在我们的服务器上，加密存放 | 新设备只凭那个登录方式就能登录 |
| **登录，密钥在你的设备上** | 只在你手里，别处都没有 | 用 Google、Apple 或 GitHub 登录，密钥仍由你持有 |
| **仅助记词，无需登录** | 只在你手里，别处都没有 | 不要邮箱，不要姓名，完全不用登录 |

下面两个选项是零知识的：我们的服务器上没有任何能打开你笔记的密钥，所以法院命令也打不开它们。第一个选项用这一点换来了便利：你的助记词存放在我们的服务器上，由我们的一把密钥保护，所以新设备只需要你的登录方式。万一我们的服务器遭到入侵，这把密钥就可能泄露。

用 Google、Apple 或 GitHub 登录？之后可以前往**设置 > 账户 > 密钥保管**，在前两个选项之间切换。如果账户只用助记词登录，助记词始终由你保管。

> [!warning] 自己留一份助记词
> 助记词能打开你的笔记。选择自行保管时，助记词一旦丢失，没有人能帮你找回。<span style="color: #e03131">今天就把它抄在纸上。</span>

## 自己验证

[GitHub 上的详细验证步骤](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/VERIFY.md)

- [ ] 打开浏览器的“网络”面板，然后编辑一条笔记。看看我们收到的是什么：一团无法读懂的文字。
- [ ] 读一读加密代码。它是公开的，而且短到一次就能读完。

| 内容 | 位置 |
| --- | --- |
| 加密本身 | [crypto.ts](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/crypto/crypto.ts) |
| 我们的服务器收到什么 | [VERIFY.md](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/VERIFY.md#tier-1-one-minute-no-tools) |
| 攻击者能做什么、不能做什么 | [THREAT_MODEL.md](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/THREAT_MODEL.md) |
| 如何报告漏洞 | [SECURITY.md](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/blob/main/SECURITY.md) |

> [!info] 一把锁管住全部
> 笔记、日记条目、书签、保险库项目和文件附件，都用同样的方式加密。[[搬家]]介绍了如何把它们一一搬过来。
