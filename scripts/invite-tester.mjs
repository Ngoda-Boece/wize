// Crée ou retire l'accès d'un testeur de la bêta fermée, sans envoyer d'e-mail.
//
//   node scripts/invite-tester.mjs add prenom@exemple.fr
//   node scripts/invite-tester.mjs revoke prenom@exemple.fr
//
// Lit NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SECRET_KEY depuis l'environnement.
// La clé secrète ne doit jamais être écrite dans ce fichier.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const [action, rawEmail] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;

if (!["add", "revoke"].includes(action) || !email?.includes("@")) {
  console.error("Usage : node scripts/invite-tester.mjs add|revoke prenom@exemple.fr");
  process.exit(1);
}
if (!url || !secret) {
  console.error("NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SECRET_KEY sont requis dans l'environnement.");
  process.exit(1);
}

const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });

async function findUser() {
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const user = data.users.find((u) => u.email?.toLowerCase() === email);
    if (user) return user;
    if (data.users.length < 200) return null;
  }
}

const existing = await findUser();

if (action === "revoke") {
  if (!existing) {
    console.log("Aucun compte pour cette adresse.");
    process.exit(0);
  }
  const { error } = await admin.auth.admin.updateUserById(existing.id, { app_metadata: { invited: false } });
  if (error) throw new Error(error.message);
  console.log("Accès IA retiré.");
  process.exit(0);
}

if (existing) {
  const { error } = await admin.auth.admin.updateUserById(existing.id, { app_metadata: { invited: true } });
  if (error) throw new Error(error.message);
  console.log("Compte existant : accès IA activé. Son mot de passe ne change pas.");
  process.exit(0);
}

const password = randomBytes(15).toString("base64url");
const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { invited: true } });
if (error) throw new Error(error.message);
console.log(`Compte créé pour ${email}`);
console.log(`Mot de passe temporaire : ${password}`);
console.log("Transmets-le en privé. Il n'est stocké nulle part ailleurs.");
