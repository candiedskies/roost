/**
 * The single place that knows household modes. Shared feature code asks these
 * rules for capabilities, labels, dashboard cards and defaults instead of
 * branching on the mode name itself.
 */
export const HOUSEHOLD_MODES = Object.freeze(['roommates', 'couple']);

export const ALL_MODULES = Object.freeze([
  'dashboard', 'calendar', 'notes', 'shopping', 'supplies',
  'money', 'chores', 'house', 'together', 'dates', 'journal', 'memories',
  'ideas', 'goals', 'checkins',
]);

const RULES = Object.freeze({
  roommates: Object.freeze({
    id: 'roommates',
    labelKey: 'mode.roommates.label',
    taglineKey: 'mode.roommates.tagline',
    memberWordKey: 'mode.roommates.memberWord',
    membersWordKey: 'mode.roommates.membersWord',
    setupTitleKey: 'mode.roommates.setupTitle',
    setupBodyKey: 'mode.roommates.setupBody',
    modules: Object.freeze([
      'dashboard', 'calendar', 'notes', 'shopping', 'supplies',
      'money', 'chores', 'house',
    ]),
    optionalModules: Object.freeze(['together', 'dates', 'memories']),
    dashboard: Object.freeze(['statement', 'bills', 'chores', 'supplies', 'calendar', 'notes']),
    permissions: Object.freeze({
      allMembersAreAdmins: false,
      hideAdminSurfaces: false,
      joinerRole: 'member',
      maxMembers: 12,
      canRemoveMembers: true,
    }),
    invites: Object.freeze({ enabled: true }),
    money: Object.freeze({ showBudgets: true, showSettlements: true, statementTitleKey: 'money.statement' }),
    checkinsDefault: false,
  }),
  couple: Object.freeze({
    id: 'couple',
    labelKey: 'mode.couple.label',
    taglineKey: 'mode.couple.tagline',
    memberWordKey: 'mode.couple.memberWord',
    membersWordKey: 'mode.couple.membersWord',
    setupTitleKey: 'mode.couple.setupTitle',
    setupBodyKey: 'mode.couple.setupBody',
    modules: Object.freeze([
      'dashboard', 'calendar', 'notes', 'shopping', 'supplies',
      'money', 'chores', 'house', 'together', 'dates', 'journal', 'memories',
      'ideas', 'goals',
    ]),
    optionalModules: Object.freeze([]),
    dashboard: Object.freeze(['countdown', 'on_this_day', 'checkin', 'goals', 'statement', 'chores']),
    permissions: Object.freeze({
      allMembersAreAdmins: true,
      hideAdminSurfaces: true,
      joinerRole: 'admin',
      maxMembers: 2,
      canRemoveMembers: false,
    }),
    invites: Object.freeze({ enabled: true }),
    money: Object.freeze({ showBudgets: true, showSettlements: true, statementTitleKey: 'money.statement' }),
    checkinsDefault: false,
  }),
});

export function isHouseholdMode(value) {
  return value === 'roommates' || value === 'couple';
}

export function modeRules(mode) {
  return RULES[mode] || RULES.roommates;
}

export function defaultsForMode(mode) {
  const rules = modeRules(mode);
  const enabled = new Set(rules.modules);
  return ALL_MODULES.map((key) => ({ key, enabled: enabled.has(key) }));
}

export function moduleDefaultsObject(mode) {
  const rules = modeRules(mode);
  return Object.fromEntries(ALL_MODULES.map((key) => [key, rules.modules.includes(key)]));
}

/** True when this member may use owner/admin controls in the current mode. */
export function canUseAdminSurfaces(rules, user) {
  if (rules.permissions.hideAdminSurfaces) return true;
  return user?.role === 'admin';
}

export function isAdminMember(user) {
  return user?.role === 'admin';
}

export function publicMode(rules) {
  return {
    id: rules.id,
    labelKey: rules.labelKey,
    taglineKey: rules.taglineKey,
    memberWordKey: rules.memberWordKey,
    membersWordKey: rules.membersWordKey,
    setupTitleKey: rules.setupTitleKey,
    setupBodyKey: rules.setupBodyKey,
    dashboard: [...rules.dashboard],
    permissions: { ...rules.permissions },
    money: { ...rules.money },
    checkinsDefault: rules.checkinsDefault,
    vocabulary: {
      member: rules.memberWordKey,
      members: rules.membersWordKey,
      adminSurfaces: !rules.permissions.hideAdminSurfaces,
    },
  };
}
