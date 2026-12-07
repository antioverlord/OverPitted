import type { OnlineQuestion, OnlineAnswer } from '../stores/multiplayer';
import type { Question } from '../stores/predict';

/** Keep presentation media separate from option identifiers and the scoring contract. */
export function communityQuestion(question: OnlineQuestion, result?: OnlineAnswer, roundMultiplier = 1): Question {
  return {
    id: question.id, label: question.label, hint: question.hint, image: question.image,
    kind: question.kind ?? ((question.multi ?? 1) > 1 ? 'driver' : 'choice'), multi: question.multi ?? 1,
    presentation: question.presentation ?? ((question.kind && question.kind !== 'choice') || (question.multi ?? 1) > 1 ? 'picker' : 'choices'),
    ordered: question.ordered ?? false,
    options: question.options.map(value => ({ value, points: (question.optionPoints?.[value] ?? question.points) * (question.multiplier ?? 1) * roundMultiplier,
      chance: question.optionChances?.[value], team: question.optionTeams?.[value], image: question.optionImages?.[value] })),
    answer: Array.isArray(result) ? [...result] : result ? [result] : [],
  };
}
