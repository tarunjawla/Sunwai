import { chooseDepartment, departmentOf } from './departments.js';

describe('departments', () => {
  it.each([
    ['roads', 'highway', 'nhai'],
    ['roads', 'main', 'pwd'],
    ['roads', 'local', 'municipal'],
    ['roads', 'unknown', 'undecided'],
    ['roads', null, 'undecided'],
    ['water', null, 'water'],
    ['electricity', null, 'electricity'],
    ['garbage', null, 'municipal'],
    ['streetlight', null, 'municipal'],
    ['drainage', null, 'municipal'],
    ['other', null, 'undecided'],
    [null, null, 'undecided'],
  ] as const)('%s on a %s road goes to %s', (category, road_type, key) => {
    expect(chooseDepartment({ category, road_type })).toBe(key);
  });

  it('ignores the kind of road when the problem is not the road', () => {
    expect(chooseDepartment({ category: 'garbage', road_type: 'highway' })).toBe('municipal');
  });

  it.each([
    ['Jaipur', 'PHED (water)'],
    ['जयपुर', 'PHED (water)'],
    ['Bangalore', 'BWSSB (water)'],
    ['बेंगलुरु', 'BWSSB (water)'],
    ['New Delhi', 'Delhi Jal Board'],
    ['Kota', 'Water department'],
    [null, 'Water department'],
  ])('uses the local name in %s', (city, name) => {
    expect(departmentOf({ category: 'water', city }).en).toBe(name);
  });

  it("keeps an official's correction over the automatic choice", () => {
    expect(departmentOf({ category: 'roads', road_type: 'highway', department: 'pwd' }).key).toBe('pwd');
  });
});
