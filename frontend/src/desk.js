const requested = import.meta.env.VITE_DESK;

export const DESK = requested === 'admin' || requested === 'clinic' ? requested : 'all';

export const DESK_ROLES = DESK === 'admin'
  ? ['admin']
  : DESK === 'clinic'
    ? ['dentist', 'receptionist']
    : ['admin', 'dentist', 'receptionist'];
