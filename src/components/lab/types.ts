/** 效果时间线的一条记录：学生刚执行了什么、实现了什么效果 */
export type TimelineItem = {
  id: number;
  command: string;
  effect: string;
  focus: string;
  time: string;
  /** 这一条正好完成了某个任务 */
  hit: boolean;
};
