// HerLink 破冰題庫：全部題目皆為 HerLink 原創撰寫。
// 機制（骰子抽題、兩人一起回答）是常見的破冰玩法；分類名稱與題目內容不抄襲任何競品。

export type IcebreakerCategoryId =
  | "daily"
  | "community"
  | "romance"
  | "whatif"
  | "either"
  | "heart";

export type IcebreakerCategory = {
  id: IcebreakerCategoryId;
  label: string;
  questions: string[];
};

export const ICEBREAKER_CATEGORIES: IcebreakerCategory[] = [
  {
    id: "daily",
    label: "日常",
    questions: [
      "今天吃過最好吃的一餐是什麼？",
      "最近一次笑到停不下來是什麼時候？",
      "放假最想待在家還是出門？都在做什麼？",
      "有沒有一首最近一直在循環的歌？",
      "早上起床第一件事通常是做什麼？",
      "如果今天突然多出三小時空閒，妳會拿來做什麼？",
      "最近有沒有追什麼劇或看什麼書？",
      "妳是咖啡派還是手搖派？最常點什麼？",
    ],
  },
  {
    id: "community",
    label: "圈內",
    questions: [
      "妳第一次發現自己喜歡女生是什麼時候？",
      "有沒有一部讓妳很有共鳴的女同電影或影集？",
      "出櫃這件事，妳覺得最難的是哪一步？",
      "妳心目中的理想約會是什麼樣子？",
      "有沒有遇過讓妳印象很深的圈內人？",
      "T、P、H 這些標籤，妳覺得準嗎？",
      "如果可以跟任何一位女明星吃頓飯，妳會選誰？",
      "妳覺得女生跟女生談戀愛，最不一樣的地方是什麼？",
    ],
  },
  {
    id: "romance",
    label: "戀愛",
    questions: [
      "妳是那種一見鍾情派，還是慢慢來派？",
      "曖昧的時候，妳會主動還是等對方先開口？",
      "妳覺得一段關係裡最重要的是什麼？",
      "有沒有做過最浪漫的一件事？",
      "吵架的時候，妳通常是先冷靜還是先講開？",
      "妳喜歡被照顧，還是照顧別人？",
      "理想的另一半要有什麼特質？說一個就好。",
      "妳相信一見鍾情嗎？為什麼？",
    ],
  },
  {
    id: "whatif",
    label: "假設",
    questions: [
      "如果明天可以瞬間移動，妳最想去哪裡？",
      "如果可以跟十年前的自己說一句話，妳會說什麼？",
      "如果中了一千萬，第一件事會做什麼？",
      "如果可以擁有一種超能力，妳想要哪一種？",
      "如果世界末日只剩一天，妳想跟誰一起過？",
      "如果可以回到任何一個人生時刻，妳想回到哪裡？",
      "如果可以跟任何人交換一天人生，妳會選誰？",
      "如果不用睡覺，每天多出八小時，妳會做什麼？",
    ],
  },
  {
    id: "either",
    label: "二選一",
    questions: [
      "山上露營還是海邊度假？",
      "早起看日出還是熬夜看星星？",
      "貓還是狗？",
      "甜的還是鹹的？",
      "下雨天待在家，還是撐傘出去散步？",
      "演唱會搖滾區還是電影院最後一排？",
      "冬天吃火鍋還是夏天吃冰？",
      "訊息秒回還是慢慢回？",
    ],
  },
  {
    id: "heart",
    label: "心事",
    questions: [
      "最近有沒有什麼事讓妳睡不著？",
      "有沒有一句話，妳一直很想對某個人說？",
      "妳通常難過的時候會做什麼？",
      "有沒有一個地方，是妳心情不好的時候會想去的？",
      "長大之後，妳覺得自己變最多的地方是什麼？",
      "有沒有一件小事，是別人做了會讓妳覺得很被在乎？",
      "如果可以許一個願望，妳現在最想要什麼？",
      "妳覺得自己最勇敢的一次是什麼時候？",
    ],
  },
];

export function drawIcebreakerQuestion(
  categoryId: IcebreakerCategoryId | "random",
  exclude?: string | null,
): { category: IcebreakerCategory; question: string } {
  const pool =
    categoryId === "random"
      ? ICEBREAKER_CATEGORIES
      : ICEBREAKER_CATEGORIES.filter((category) => category.id === categoryId);
  const category = pool[Math.floor(Math.random() * pool.length)];
  const candidates = category.questions.filter((question) => question !== exclude);
  const question =
    candidates[Math.floor(Math.random() * candidates.length)] ?? category.questions[0];
  return { category, question };
}
