import { createContext, useContext } from 'react';
import { Identity } from './api';

export const IdentityContext = createContext<Identity | null>(null);

export function useAccess() {
  const me = useContext(IdentityContext);
  if (!me) throw Error('Sign in to manage releases.');
  const admin = me.role === 'admin';
  const teams = me.scope?.teams;
  return {
    me,
    admin,
    teams,
    operate: admin || (!teams && me.role === 'operator'),
    review: admin || (!teams && me.role === 'approver'),
    owns: (team: string) => me.role === 'approver' && !!teams?.includes(team),
    publish: (team: string) => admin || (me.role === 'operator' && !!teams?.includes(team)),
  };
}
