/**
 * 合规 Unicode 标准表情清单（闭环 L2）。
 *
 * 零第三方包依赖，基于 Unicode 标准公共表情码点组织为 6 大分类，
 * 显式涵盖多码点 ZWJ 组合表情（如 `❤️‍🔥`、`👨‍💻`、`👨‍👩‍👧‍👦`），并随 locale 提供无障碍 `aria-label`。
 */

export type EmojiCategoryId =
  "smileys" | "gestures" | "celebration" | "nature" | "food" | "objects";

export interface EmojiEntry {
  emoji: string;
  zh: string;
  en: string;
}

export interface EmojiCategory {
  id: EmojiCategoryId;
  icon: string;
  titleKey:
    | "editor.emojiCategorySmileys"
    | "editor.emojiCategoryGestures"
    | "editor.emojiCategoryCelebration"
    | "editor.emojiCategoryNature"
    | "editor.emojiCategoryFood"
    | "editor.emojiCategoryObjects";
  items: ReadonlyArray<EmojiEntry>;
}

export const EMOJI_GRID_COLS = 8;

export const EMOJI_CATEGORIES: ReadonlyArray<EmojiCategory> = [
  {
    id: "smileys",
    icon: "😀",
    titleKey: "editor.emojiCategorySmileys",
    items: [
      { emoji: "😀", zh: "开心大笑", en: "Grinning face" },
      { emoji: "😄", zh: "眯眼笑", en: "Grinning face with smiling eyes" },
      { emoji: "😁", zh: "露齿笑", en: "Beaming face" },
      { emoji: "😆", zh: "捧腹笑", en: "Grinning squinting face" },
      { emoji: "😅", zh: "尴尬笑", en: "Grinning face with sweat" },
      { emoji: "😂", zh: "笑哭", en: "Face with tears of joy" },
      { emoji: "🤣", zh: "笑到打滚", en: "Rolling on the floor laughing" },
      { emoji: "😊", zh: "微笑脸红", en: "Smiling face with smiling eyes" },
      { emoji: "🙂", zh: "微笑", en: "Slightly smiling face" },
      { emoji: "😉", zh: "眨眼", en: "Winking face" },
      { emoji: "😍", zh: "花痴喜爱", en: "Smiling face with heart-eyes" },
      { emoji: "🥰", zh: "充满爱意", en: "Smiling face with hearts" },
      { emoji: "😘", zh: "飞吻", en: "Face blowing a kiss" },
      { emoji: "😋", zh: "美味馋嘴", en: "Face savoring food" },
      { emoji: "😎", zh: "酷墨镜", en: "Smiling face with sunglasses" },
      { emoji: "🤔", zh: "思考", en: "Thinking face" },
      { emoji: "🫡", zh: "敬礼收到", en: "Saluting face" },
      { emoji: "😮‍💨", zh: "长舒一口气", en: "Face exhaling" },
      { emoji: "😵‍💫", zh: "晕头转向", en: "Face with spiral eyes" },
      { emoji: "🥳", zh: "派对庆祝", en: "Partying face" },
      { emoji: "😮", zh: "惊讶", en: "Face with open mouth" },
      { emoji: "😢", zh: "流泪", en: "Crying face" },
      { emoji: "😭", zh: "放声大哭", en: "Loudly crying face" },
      { emoji: "❤️‍🔥", zh: "炽热的心", en: "Heart on fire" },
    ],
  },
  {
    id: "gestures",
    icon: "👍",
    titleKey: "editor.emojiCategoryGestures",
    items: [
      { emoji: "👍", zh: "点赞", en: "Thumbs up" },
      { emoji: "👎", zh: "点踩", en: "Thumbs down" },
      { emoji: "👏", zh: "鼓掌", en: "Clapping hands" },
      { emoji: "🙌", zh: "举手欢呼", en: "Raising hands" },
      { emoji: "🤝", zh: "握手合作", en: "Handshake" },
      { emoji: "🙏", zh: "感谢祈愿", en: "Folded hands" },
      { emoji: "💪", zh: "加油力量", en: "Flexed biceps" },
      { emoji: "👋", zh: "挥手招呼", en: "Waving hand" },
      { emoji: "👌", zh: "没问题 OK", en: "OK hand" },
      { emoji: "✌️", zh: "胜利手势", en: "Victory hand" },
      { emoji: "🤞", zh: "祝好运", en: "Crossed fingers" },
      { emoji: "👀", zh: "关注围观", en: "Eyes" },
      { emoji: "🧠", zh: "头脑风暴", en: "Brain" },
      { emoji: "👨‍💻", zh: "程序员", en: "Technologist" },
      { emoji: "👩‍🔬", zh: "研究员", en: "Scientist" },
      { emoji: "👨‍👩‍👧‍👦", zh: "一家四口", en: "Family" },
    ],
  },
  {
    id: "celebration",
    icon: "🎉",
    titleKey: "editor.emojiCategoryCelebration",
    items: [
      { emoji: "🎉", zh: "礼花庆祝", en: "Party popper" },
      { emoji: "🎊", zh: "彩球庆祝", en: "Confetti ball" },
      { emoji: "✨", zh: "闪耀亮点", en: "Sparkles" },
      { emoji: "🔥", zh: "火热热门", en: "Fire" },
      { emoji: "⭐", zh: "星星收藏", en: "Star" },
      { emoji: "🌟", zh: "闪亮之星", en: "Glowing star" },
      { emoji: "💡", zh: "灵感提示", en: "Light bulb" },
      { emoji: "💯", zh: "一百分", en: "Hundred points" },
      { emoji: "✅", zh: "已完成勾选", en: "Check mark button" },
      { emoji: "❌", zh: "错误叉号", en: "Cross mark" },
      { emoji: "⚠️", zh: "注意警告", en: "Warning" },
      { emoji: "📌", zh: "置顶图钉", en: "Pushpin" },
      { emoji: "🚀", zh: "火箭发布", en: "Rocket" },
      { emoji: "🎯", zh: "命中目标", en: "Bullseye" },
      { emoji: "🏆", zh: "奖杯冠军", en: "Trophy" },
      { emoji: "❤️", zh: "红心喜爱", en: "Red heart" },
    ],
  },
  {
    id: "nature",
    icon: "🍀",
    titleKey: "editor.emojiCategoryNature",
    items: [
      { emoji: "🌈", zh: "彩虹", en: "Rainbow" },
      { emoji: "☀️", zh: "晴朗太阳", en: "Sun" },
      { emoji: "🌙", zh: "弯月", en: "Crescent moon" },
      { emoji: "⚡", zh: "闪电高效", en: "High voltage" },
      { emoji: "🌸", zh: "樱花", en: "Cherry blossom" },
      { emoji: "🍀", zh: "四叶草幸运", en: "Four leaf clover" },
      { emoji: "🌲", zh: "常青树", en: "Evergreen tree" },
      { emoji: "🌊", zh: "海浪", en: "Water wave" },
      { emoji: "🐶", zh: "小狗", en: "Dog face" },
      { emoji: "🐱", zh: "小猫", en: "Cat face" },
      { emoji: "🦊", zh: "狐狸", en: "Fox" },
      { emoji: "🐼", zh: "熊猫", en: "Panda" },
      { emoji: "🦄", zh: "独角兽", en: "Unicorn" },
      { emoji: "🐝", zh: "蜜蜂", en: "Honeybee" },
      { emoji: "🦋", zh: "蝴蝶", en: "Butterfly" },
      { emoji: "🐢", zh: "乌龟", en: "Turtle" },
    ],
  },
  {
    id: "food",
    icon: "☕",
    titleKey: "editor.emojiCategoryFood",
    items: [
      { emoji: "☕", zh: "热咖啡", en: "Hot beverage" },
      { emoji: "🍵", zh: "热茶", en: "Teacup" },
      { emoji: "🍎", zh: "红苹果", en: "Red apple" },
      { emoji: "🍓", zh: "草莓", en: "Strawberry" },
      { emoji: "🥑", zh: "牛油果", en: "Avocado" },
      { emoji: "🍋", zh: "柠檬", en: "Lemon" },
      { emoji: "🍔", zh: "汉堡", en: "Hamburger" },
      { emoji: "🍕", zh: "披萨", en: "Pizza" },
      { emoji: "🍜", zh: "热汤面", en: "Steaming bowl" },
      { emoji: "🍣", zh: "寿司", en: "Sushi" },
      { emoji: "🍰", zh: "蛋糕", en: "Shortcake" },
      { emoji: "🍩", zh: "甜甜圈", en: "Doughnut" },
      { emoji: "🍪", zh: "曲奇饼干", en: "Cookie" },
      { emoji: "🍺", zh: "啤酒", en: "Beer mug" },
      { emoji: "🥂", zh: "碰杯庆祝", en: "Clinking glasses" },
      { emoji: "🧋", zh: "珍珠奶茶", en: "Bubble tea" },
    ],
  },
  {
    id: "objects",
    icon: "📝",
    titleKey: "editor.emojiCategoryObjects",
    items: [
      { emoji: "📝", zh: "备忘笔记", en: "Memo" },
      { emoji: "📄", zh: "文档页面", en: "Page facing up" },
      { emoji: "📁", zh: "文件夹", en: "File folder" },
      { emoji: "📊", zh: "数据图表", en: "Bar chart" },
      { emoji: "📈", zh: "增长趋势", en: "Chart increasing" },
      { emoji: "📅", zh: "日历排期", en: "Calendar" },
      { emoji: "💬", zh: "对话气泡", en: "Speech balloon" },
      { emoji: "🔔", zh: "提醒铃铛", en: "Bell" },
      { emoji: "🔒", zh: "安全锁定", en: "Locked" },
      { emoji: "🔑", zh: "密钥钥匙", en: "Key" },
      { emoji: "🛠️", zh: "工程工具", en: "Hammer and wrench" },
      { emoji: "⚙️", zh: "设置齿轮", en: "Gear" },
      { emoji: "💻", zh: "笔记本电脑", en: "Laptop" },
      { emoji: "📱", zh: "手机", en: "Mobile phone" },
      { emoji: "📦", zh: "软件包", en: "Package" },
      { emoji: "🔗", zh: "链接", en: "Link" },
    ],
  },
];
