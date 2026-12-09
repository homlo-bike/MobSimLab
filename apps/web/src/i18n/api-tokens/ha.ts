import type { ApiTokensMessages } from "./en";

/** API token messages (ha). */
export const apiTokensHa = {
  "apiTokens.tab": "Alamomin API",
  "apiTokens.intro":
    "Alamomin API suna barin rubutattun umarni su kira API na wannan tsarin. Alama tana aiki da hakkokinka, an iyakance ta ga izini da ayyukan da ka zaɓa, kuma tana daina aiki idan wa'adinta ya ƙare, an soke ta, ko ba ka zama Owner ko Admin ba.",
  "apiTokens.reference": "Bayanin API",
  "apiTokens.new": "Sabuwar alamar API",
  "apiTokens.permissions": "Izini",
  "apiTokens.perm.projects:read": "Karanta ayyuka",
  "apiTokens.perm.projects:write": "Gyara ayyuka",
  "apiTokens.perm.projects:manage": "Sarrafa ayyuka (ƙirƙira, mambobi, rabawa, sharewa)",
  "apiTokens.perm.agents:assign": "Sarrafa da ba da wakilan AI",
  "apiTokens.perm.users:manage": "Sarrafa masu amfani",
  "apiTokens.perm.plugins:manage": "Sarrafa ƙari-ƙari da yadudduka na taswira",
  "apiTokens.perm.audit:read": "Karanta rajistar bincike",
  "apiTokens.projects": "Ayyuka",
  "apiTokens.allProjects": "Duk ayyukan da nake memba",
  "apiTokens.chosenProjects": "Waɗannan ayyukan kawai",
  "apiTokens.allShort": "Duka",
  "apiTokens.expiresIn": "Wa'adi yana ƙarewa bayan (kwanaki)",
  "apiTokens.create": "Ƙirƙiri alama",
  "apiTokens.none": "Babu alamomin API tukuna.",
  "apiTokens.col.madeBy": "Wanda ya ƙirƙira",
  "apiTokens.col.expires": "Ƙarewa",
  "apiTokens.col.lastUsed": "Amfani na ƙarshe",
  "apiTokens.col.state": "Matsayi",
  "apiTokens.never": "Ba taɓa ba",
  "apiTokens.state.live": "Mai aiki",
  "apiTokens.state.expired": "Wa'adi ya ƙare",
  "apiTokens.state.revoked": "An soke",
  "apiTokens.state.maker_lost": "Wanda ya ƙirƙira ba admin ba ne yanzu",
  "apiTokens.revoke": "Soke",
  "apiTokens.confirmRevoke":
    "A soke {name}? Rubutattun umarnin da ke amfani da ita za su daina aiki nan take.",
} satisfies ApiTokensMessages;
