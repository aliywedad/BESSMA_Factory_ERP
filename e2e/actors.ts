// Dev-seed test accounts (see actors.md). Every account uses the same secret in development.
export const SECRET = '1234';
export const A = {
  viewer: { phone: '22000001', secret: SECRET }, // admin with the "Read only" role
  superAdmin: { phone: '22000002', secret: SECRET },
  adminB: { phone: '22000005', secret: SECRET },
  driverA1: { phone: '33000001', secret: SECRET },
  disabled: { phone: '33000009', secret: SECRET },
};
