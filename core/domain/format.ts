/** «1 вакансия», «2 вакансии», «938 вакансий». */
export function pluralVacancies(count: number): string {
  const tail = Math.abs(count) % 100;
  const last = tail % 10;
  if (tail >= 11 && tail <= 14) return `${count} вакансий`;
  if (last === 1) return `${count} вакансия`;
  if (last >= 2 && last <= 4) return `${count} вакансии`;
  return `${count} вакансий`;
}
