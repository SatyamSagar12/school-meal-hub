// School administration (/api/school, /api/account): staff list, adding staff
// accounts (admin only), password resets, removing staff, and deleting one's own account.
import { createUser, getUserByEmail, hashPassword, isPlatformAdmin } from "./auth.js";
import { ApiError, json, nowIso, readJson } from "./http.js";

const requireAdmin = (who) => {
  if (who.role !== "admin") throw new ApiError(403, "Only the school admin can do this");
};

async function memberOfSchool(env, who, userId) {
  const m = await env.DB.prepare("SELECT user_id, role FROM memberships WHERE user_id = ? AND school_id = ?").bind(userId, who.schoolId).first();
  if (!m) throw new ApiError(404, "That staff member is not in your school");
  return m;
}

const adminCount = async (env, schoolId) =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM memberships WHERE school_id = ? AND role = 'admin'").bind(schoolId).first()).n;

export async function handleSchool(request, env, path, who) {
  const method = request.method;

  if (path === "/api/school" && method === "GET") {
    const school = await env.DB.prepare("SELECT id, name, created_at FROM schools WHERE id = ?").bind(who.schoolId).first();
    const { results: members } = await env.DB.prepare(
      `SELECT u.id AS user_id, u.full_name, u.email, m.role, m.created_at
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.school_id = ? ORDER BY m.role, u.full_name`,
    )
      .bind(who.schoolId)
      .all();
    return json({ id: school.id, name: school.name, role: who.role, members, platform_admin: isPlatformAdmin(env, who.email) });
  }

  // The admin creates a staff (or co-admin) login for their own school.
  if (path === "/api/school/members" && method === "POST") {
    requireAdmin(who);
    const body = await readJson(request);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const fullName = String(body.full_name || "").trim();
    const role = body.role === "admin" ? "admin" : "staff";
    if (fullName.length < 2) throw new ApiError(422, "Enter the staff member's name");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(422, "Enter a valid email address");
    if (password.length < 6) throw new ApiError(422, "Password should be at least 6 characters.");
    if (await getUserByEmail(env, email)) throw new ApiError(409, "An account with this email already exists");
    const userId = await createUser(env, { email, password, fullName, schoolId: who.schoolId, role });
    return json({ ok: true, user_id: userId }, 201);
  }

  const member = path.match(/^\/api\/school\/members\/([0-9a-f-]{36})(\/password)?$/);
  if (member) {
    requireAdmin(who);
    const [, userId, passwordPath] = member;
    const m = await memberOfSchool(env, who, userId);

    if (passwordPath && method === "POST") {
      const { password } = await readJson(request);
      if (String(password || "").length < 6) throw new ApiError(422, "Password should be at least 6 characters.");
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(await hashPassword(String(password)), nowIso(), userId),
        env.DB.prepare("DELETE FROM refresh_tokens WHERE user_id = ?").bind(userId), // sign them out everywhere
      ]);
      return json({ ok: true });
    }

    if (!passwordPath && method === "PATCH") {
      const { role } = await readJson(request);
      if (role !== "admin" && role !== "staff") throw new ApiError(422, "Role must be admin or staff");
      if (m.role === "admin" && role === "staff" && (await adminCount(env, who.schoolId)) <= 1) {
        throw new ApiError(409, "A school needs at least one admin. Make someone else admin first.");
      }
      await env.DB.prepare("UPDATE memberships SET role = ? WHERE user_id = ?").bind(role, userId).run();
      return json({ ok: true });
    }

    if (!passwordPath && method === "DELETE") {
      if (userId === who.userId) throw new ApiError(409, "Use “Delete my account” to remove yourself.");
      // Removing a member deletes their login; the school's records stay.
      await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();
      return json({ ok: true });
    }
  }

  if (path === "/api/account" && method === "DELETE") {
    const others = (await env.DB.prepare("SELECT COUNT(*) AS n FROM memberships WHERE school_id = ? AND user_id <> ?").bind(who.schoolId, who.userId).first()).n;
    if (who.role === "admin" && others > 0 && (await adminCount(env, who.schoolId)) <= 1) {
      throw new ApiError(409, "You are the only admin. Make another staff member admin (or remove all staff) before deleting your account.");
    }
    const statements = [env.DB.prepare("DELETE FROM users WHERE id = ?").bind(who.userId)];
    // The last member leaving deletes the school and all of its records.
    if (others === 0) statements.push(env.DB.prepare("DELETE FROM schools WHERE id = ?").bind(who.schoolId));
    await env.DB.batch(statements);
    return json({ ok: true, school_deleted: others === 0 });
  }

  throw new ApiError(404, "Not found");
}
