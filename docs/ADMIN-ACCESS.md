# Initial administrator and delegated employee accounts

## First launch on a clean Windows installation

When the local user store is completely empty, HASSOUN ERP creates one local bootstrap administrator:

- Username: `hassan`
- Temporary password: `521363`

The temporary password is never stored as plaintext. The application derives a salted PBKDF2-SHA-256 hash and stores that hash in the local user store.

**The first successful login is blocked until the administrator chooses a new password of at least 12 characters and confirms it.** Do not continue using the temporary password.

The bootstrap runs only when the local user list is empty. It does not overwrite existing users or recreate an administrator if users already exist. If an installation already contains user records but no active administrator, the app stops and requires controlled recovery rather than silently creating a new admin.

## Delegating employee-account creation

1. Sign in as the top-level administrator.
2. Open Users and Permissions.
3. Find the employee who should be allowed to create employee accounts.
4. Select **Grant permission** in the employee-account creation column.
5. That delegated manager can create accounts only for the operational roles: accountant, storekeeper, HR, and viewer.
6. The delegated manager can manage only accounts they created. They cannot create another top-level administrator, grant this permission, or delete administrator accounts.
7. The top-level administrator can revoke the permission at any time.

## Scope

These accounts are local to the current Windows installation. They do not become shared company/server accounts or synchronize to Android until a central server is deployed, configured, and the central user-management workflow is enabled and tested.
