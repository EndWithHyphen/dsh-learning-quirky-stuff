export function singleReviewLabel(state) {
  if (state === 'suspended') return '本题已停用';
  return state === 'enrolled' ? '已加入复习' : '只加入本题';
}

export function groupReviewLabel(count, states) {
  if (states.length === count && states.every(Boolean)) {
    if (count === 1) return singleReviewLabel(states[0]);
    const suspended = states.filter((state) => state === 'suspended').length;
    return suspended ? `${count - suspended} 题在复习中，${suspended} 题已停用` : '已全部加入复习';
  }
  return count > 1 ? '全部加入今日复习' : '将自测题加入今日复习';
}

export function enrollmentNotice({ total, suspended }) {
  return suspended
    ? `已加入 ${total - suspended} 道，${suspended} 道已停用。`
    : `${total} 道自测题已加入今日复习。`;
}
