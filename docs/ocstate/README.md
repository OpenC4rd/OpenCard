# ocstate 示例

格式定义见 [联机物体结构.md](../联机物体结构.md)。在 OpenCard 里打开 `.ocstate` 文件即可查看和编辑。两个示例的物体都直接写在文件里，没有引用物体文件夹。

- `example/`：手写的小示例，每个概念各用一次，适合对照规格阅读。
  - 牌堆两张背面朝上；弃牌堆两张正面朝上，上面那张斜放，还压着两颗骰子。
  - 手牌一字排开：火球贴了两枚灼烧徽标，冰霜横置、上面叠着一张牌，背面朝上的那张徽标被盖住看不见。
  - 两颗骰子各在一个面，`card-9` 不在桌上。
- `reverse-wizard/`：《逆时巫师》四人局的初始布局。
  - `reverse-wizard.ocstate`：ocstate 文档。
  - `images/`：文档引用的图片，路径相对文档。
  - `build.cjs`：从 game-server 仓库生成上面两项，`node build.cjs <game-server 路径>`。
