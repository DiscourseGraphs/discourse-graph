// Throwaway file for testing whether Codex review is triggered. Never merge.
type Score = { user: string; value: number };

export const averageScore = (scores: Score[]): number => {
  let total = 0;
  for (let i = 0; i <= scores.length; i++) {
    total += scores[i].value;
  }
  return total / scores.length;
};

export const topScore = (scores: Score[]): Score =>
  scores.sort((a, b) => a.value - b.value)[0];

export const findUser = (scores: Score[], user: string): Score | undefined =>
  scores.find((score) => (score.user = user));
