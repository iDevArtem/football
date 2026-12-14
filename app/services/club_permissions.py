"""Club role-based permission matrix (Spec §5.2)."""

VALID_CLUB_ROLES: tuple[str, ...] = ("owner", "manager", "coach", "player")
_PRIVILEGED_ROLES = frozenset({"owner", "manager"})


def _is_active_membership(membership: dict | None) -> bool:
    return bool(membership and membership.get("status") == "active")


def has_club_role(membership: dict | None, roles: tuple[str, ...]) -> bool:
    """Return True when membership is active and holds at least one role in ``roles``."""
    if not _is_active_membership(membership):
        return False
    member_roles = set(membership.get("roles") or [])
    return any(role in member_roles for role in roles)


def can_manage_club_games(membership: dict | None, is_super_admin: bool = False) -> bool:
    """Return True for super-admins or active club owners/managers."""
    if is_super_admin:
        return True
    return has_club_role(membership, ("owner", "manager"))


def can_manage_requests(membership: dict | None, is_super_admin: bool = False) -> bool:
    """Return True for super-admins or active club owners/managers."""
    if is_super_admin:
        return True
    return has_club_role(membership, ("owner", "manager"))


def can_manage_club_settings(membership: dict | None, is_super_admin: bool = False) -> bool:
    """Return True for super-admins or active club owners."""
    if is_super_admin:
        return True
    return has_club_role(membership, ("owner",))


def can_link_club_chats(membership: dict | None, is_super_admin: bool = False) -> bool:
    """Return True for super-admins or active club owners/managers."""
    if is_super_admin:
        return True
    return has_club_role(membership, ("owner", "manager"))


def can_assign_roles(
    actor_membership: dict | None,
    target_roles: list[str],
    existing_target_roles: list[str] | None,
    is_super_admin: bool = False,
) -> bool:
    """Validate whether actor may set ``target_roles`` given ``existing_target_roles``.

    - ``target_roles`` must be non-empty and contain only valid club roles.
    - ``owner`` and super-admins can assign/remove any valid roles.
    - ``manager`` can assign/remove ``player`` and ``coach`` only, without adding or
      removing ``owner`` or ``manager``.
    """
    if not target_roles or any(role not in VALID_CLUB_ROLES for role in target_roles):
        return False
    if is_super_admin:
        return True
    if not has_club_role(actor_membership, ("owner", "manager")):
        return False
    if has_club_role(actor_membership, ("owner",)):
        return True

    # Actor is a manager (not an owner): cannot add or remove owner/manager roles.
    existing_privileged = set(existing_target_roles or []) & _PRIVILEGED_ROLES
    target_privileged = set(target_roles) & _PRIVILEGED_ROLES
    return existing_privileged == target_privileged


def can_remove_member(
    actor_membership: dict | None,
    target_membership: dict | None,
    is_super_admin: bool = False,
) -> bool:
    """Validate whether actor may remove ``target_membership`` from the club.

    - Active members can always remove themselves (leave the club); last-owner
      protection is enforced at the repository layer.
    - ``owner`` and super-admins can remove any member.
    - ``manager`` can remove members who do not hold ``owner`` or ``manager`` roles.
    """
    if not target_membership:
        return False
    if is_super_admin:
        return True
    if not _is_active_membership(actor_membership):
        return False

    actor_uid = actor_membership.get("user_id")
    target_uid = target_membership.get("user_id")
    if actor_uid is not None and actor_uid == target_uid:
        return True

    if has_club_role(actor_membership, ("owner",)):
        return True
    if has_club_role(actor_membership, ("manager",)):
        target_roles = set(target_membership.get("roles") or [])
        return not bool(target_roles & _PRIVILEGED_ROLES)
    return False


def can_create_invite_with_roles(
    actor_membership: dict | None,
    default_roles: list[str],
    is_super_admin: bool = False,
) -> bool:
    """Validate whether actor may create an invite granting ``default_roles``."""
    if not default_roles or any(role not in VALID_CLUB_ROLES for role in default_roles):
        return False
    if is_super_admin:
        return True
    if has_club_role(actor_membership, ("owner",)):
        return True
    if has_club_role(actor_membership, ("manager",)):
        return not bool(set(default_roles) & _PRIVILEGED_ROLES)
    return False
