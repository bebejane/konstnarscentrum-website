import { withAuth } from 'next-auth/middleware';

// Next 16 renamed `middleware` to `proxy` (Node.js runtime). next-auth's
// default middleware export is `withAuth()`, but Next can only detect a
// function export when it is declared in this file.
export default withAuth({});

export const config = { matcher: ['/konstnar/konto'] };
