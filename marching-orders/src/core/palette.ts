/**
 * Crumb colours. Pictures are written as strings of these letters ('.' is an
 * empty spot on the plate). The index of a colour is its id everywhere else.
 */
export interface Crumb {
  key: string;
  name: string;
  base: string;
  dark: string;
  light: string;
}

export const CRUMBS: Crumb[] = [
  { key: 'R', name: 'red', base: '#E5383B', dark: '#A3191F', light: '#FF7A73' },
  { key: 'O', name: 'orange', base: '#F7882F', dark: '#B9561A', light: '#FFB36B' },
  { key: 'Y', name: 'yellow', base: '#FFD23F', dark: '#C79A12', light: '#FFF08A' },
  { key: 'G', name: 'green', base: '#4CBF56', dark: '#23812E', light: '#8BE58F' },
  { key: 'B', name: 'blue', base: '#3A86FF', dark: '#1D4FB3', light: '#86B7FF' },
  { key: 'P', name: 'purple', base: '#9B5DE5', dark: '#5E2D9E', light: '#C69BFF' },
  { key: 'K', name: 'pink', base: '#FF8FC7', dark: '#C9508C', light: '#FFC4E2' },
  { key: 'W', name: 'cream', base: '#FFF4D6', dark: '#CDB98C', light: '#FFFFFF' },
  { key: 'N', name: 'brown', base: '#9A5B34', dark: '#5E331A', light: '#C98A5E' },
  { key: 'D', name: 'charcoal', base: '#45404F', dark: '#221F29', light: '#77717F' },
];

export const colourOf = (key: string): number => CRUMBS.findIndex((c) => c.key === key);
