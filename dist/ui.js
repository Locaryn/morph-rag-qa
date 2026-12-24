// Panneau Studio des documents : indexer un fichier, puis retrouver les
// passages qui répondent à une question. Le morph ne rédige pas de réponse, il
// montre les passages et leur source.
(function () {
  "use strict";

  // ── Le gabarit du panneau ─────────────────────────────────────────────────
  // Rendu dans le document, avec les seules classes de l'application : le
  // thème clair ou sombre s'applique sans rien recopier. Le texte passe par
  // `textContent`, jamais par du HTML assemblé.

  /** Les propriétés de style se posent une à une, jamais par l'attribut
   *  `style` : la politique de sécurité de l'application peut le bloquer. */
  function poser(noeud, styles) {
    for (const [cle, valeur] of Object.entries(styles || {})) noeud.style[cle] = valeur;
    return noeud;
  }

  function el(balise, attributs, enfants, styles) {
    const noeud = document.createElement(balise);
    for (const [cle, valeur] of Object.entries(attributs || {})) {
      if (valeur === false || valeur == null) continue;
      noeud.setAttribute(cle, valeur === true ? "" : String(valeur));
    }
    noeud.append(...(enfants || []));
    return poser(noeud, styles);
  }

  function pont() {
    return window.locaryn || window.LocarynPluginAPI || null;
  }

  function texteErreur(e) {
    return String((e && e.message) || e)
      .replace(/^Error:\s*/, "")
      .replace(/^JSON-RPC error: code=-?\d+, message=/, "");
  }

  /** Appeler un outil du morph ; sa réponse arrive en texte JSON. */
  async function appeler(outil, entree) {
    const api = pont();
    if (!api || !api.invokeExtensionTool) {
      throw new Error("L'application ne répond pas à ce panneau. Rouvrez le Studio.");
    }
    const brut = await api.invokeExtensionTool(outil, entree || {});
    if (typeof brut !== "string") return brut;
    try {
      return JSON.parse(brut);
    } catch (_) {
      // Un outil peut aussi rendre un message en clair : c'est lui qu'on montre.
      throw new Error(brut || "Réponse vide.");
    }
  }

  function bloc(titre, enfants) {
    const tete = titre ? [el("h3", { class: "locaryn-gen-label" }, [titre], { margin: "0" })] : [];
    return el("section", { class: "locaryn-gen-block" }, [...tete, ...enfants]);
  }

  function indication(texte) {
    return el("p", { class: "locaryn-field-hint" }, texte ? [texte] : []);
  }

  function champ(libelle, controle, aide) {
    const enfants = [el("label", { class: "locaryn-field-label", for: controle.id }, [libelle]), controle];
    if (aide) enfants.push(indication(aide));
    return el("div", { class: "locaryn-field" }, enfants, { minWidth: "0" });
  }

  function bouton(texte, genre, action) {
    const b = el("button", { type: "button", class: genre === "principal" ? "locaryn-btn-primary" : "locaryn-btn-ghost" }, [texte], {
      minHeight: "40px",
    });
    b.addEventListener("click", action);
    return b;
  }

  /** Deux colonnes dès que la place mesurée le permet, une seule sinon. */
  function colonnes(gauche, droite, seuil, largeurMax) {
    const grille = el("div", {}, [gauche, droite], {
      display: "grid",
      alignItems: "start",
      gap: "16px",
      width: "100%",
      maxWidth: largeurMax || "none",
      gridTemplateColumns: "minmax(0,1fr)",
    });
    new ResizeObserver(() => {
      const voulu = grille.getBoundingClientRect().width >= seuil ? "minmax(0,1fr) minmax(0,1fr)" : "minmax(0,1fr)";
      if (grille.style.gridTemplateColumns !== voulu) grille.style.gridTemplateColumns = voulu;
    }).observe(grille);
    return grille;
  }

  function pile(enfants) {
    return el("div", {}, enfants, { display: "flex", flexDirection: "column", gap: "16px", minWidth: "0" });
  }

  /** La zone de résultat : vide, en cours, en erreur ou remplie. */
  function zoneResultat(titre, vide) {
    const contenu = el("div", { "aria-live": "polite" }, [], { display: "flex", flexDirection: "column", gap: "12px", minWidth: "0" });
    const noeud = bloc(titre, [contenu]);
    let horloge = 0;
    const montrer = (enfants) => {
      clearInterval(horloge);
      contenu.replaceChildren(...enfants);
    };
    const zone = {
      noeud: noeud,
      vider: () => montrer([indication(vide)]),
      erreur: (e) => montrer([el("div", { class: "locaryn-gen-error", role: "alert" }, [texteErreur(e)], { overflowWrap: "anywhere" })]),
      remplir: montrer,
      /** L'attente dit depuis combien de temps : un moteur local peut être lent. */
      attendre: (texte) => {
        const depart = Date.now();
        const secondes = el("span", { "aria-hidden": "true" });
        montrer([el("p", { class: "locaryn-field-hint", role: "status" }, [texte, secondes])]);
        horloge = setInterval(() => {
          if (!secondes.isConnected) return clearInterval(horloge);
          secondes.textContent = " " + Math.floor((Date.now() - depart) / 1000) + " s";
        }, 1000);
      },
    };
    zone.vider();
    return zone;
  }

  /** Un bouton qui lance un travail : désactivé tant qu'il manque une saisie,
   *  et pendant le travail. L'échec s'affiche dans la zone de résultat. */
  function lancer(b, zone, attente, pret, travail) {
    let occupe = false;
    const libelle = b.textContent;
    const actualiser = () => {
      b.disabled = occupe || !pret();
      b.textContent = occupe ? attente : libelle;
    };
    b.addEventListener("click", async () => {
      if (occupe || !pret()) return;
      occupe = true;
      actualiser();
      zone.attendre(attente);
      try {
        zone.remplir(await travail());
      } catch (e) {
        console.warn("[panneau]", e);
        zone.erreur(e);
      } finally {
        occupe = false;
        actualiser();
      }
    });
    actualiser();
    return actualiser;
  }

  function texteRendu(texte) {
    return el("div", {}, [texte], { whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: "1.6", fontSize: "var(--text-base)" });
  }

  /** Un chemin de fichier : saisi, ou choisi si l'application le propose. */
  function champFichier(id, libelle, exemple, extensions, change) {
    const saisie = el("input", { class: "locaryn-input", id: id, type: "text", placeholder: exemple, spellcheck: "false" }, [], { minWidth: "0" });
    saisie.addEventListener("input", change);
    const ligne = el("div", { class: "locaryn-field-row" }, [saisie]);
    const api = pont();
    if (api && api.files && typeof api.files.pick === "function") {
      ligne.append(
        bouton("Choisir…", "discret", async () => {
          try {
            const chemin = await api.files.pick({ label: libelle, extensions: extensions });
            if (!chemin) return;
            saisie.value = chemin;
            change();
          } catch (e) {
            console.warn("[panneau] choix du fichier :", e);
            if (api.ui && api.ui.showToast) api.ui.showToast("Choix du fichier impossible : " + texteErreur(e), "error");
          }
        }),
      );
    }
    const champComplet = el("div", { class: "locaryn-field" }, [el("label", { class: "locaryn-field-label", for: id }, [libelle]), ligne], { minWidth: "0" });
    return { noeud: champComplet, saisie: saisie };
  }

  // ── Documents ─────────────────────────────────────────────────────────────
  const TEXTES = ["md", "txt", "csv", "json", "html", "rst", "log"];

  class LocarynRagQaPanel extends HTMLElement {
    connectedCallback() {
      if (this.firstChild) return;
      this.style.display = "block";
      this.etat = el("div", { "aria-live": "polite" }, [indication("Lecture de l'index…")], { display: "flex", flexDirection: "column", gap: "4px" });
      const retour = el("div", { "aria-live": "polite" }, [indication("Le texte est découpé en passages, gardés sur cette machine.")]);
      const zone = zoneResultat("Passages retrouvés", "Les passages les plus proches de la question s'afficheront ici, avec leur source.");
      const questionPrete = () => question.value.trim() !== "";

      // Indexer
      let occupe = false;
      const indexer = bouton("Indexer", "discret", async () => {
        const chemin = fichier.saisie.value.trim();
        if (!chemin || occupe) return;
        occupe = true;
        majIndex();
        retour.replaceChildren(indication("Indexation en cours…"));
        try {
          const r = await appeler("index_document", { file_path: chemin });
          fichier.saisie.value = "";
          retour.replaceChildren(indication(r.source + " : " + r.chunks_indexed + " passages indexés, " + r.total_chunks + " au total."));
          await this.lireEtat();
        } catch (e) {
          console.warn("[documents] indexation :", e);
          retour.replaceChildren(el("div", { class: "locaryn-gen-error", role: "alert" }, [texteErreur(e)], { overflowWrap: "anywhere" }));
        } finally {
          occupe = false;
          majIndex();
        }
      });
      const majIndex = () => {
        indexer.disabled = occupe || !fichier.saisie.value.trim();
        indexer.textContent = occupe ? "Indexation…" : "Indexer";
      };
      const fichier = champFichier("rag-fichier", "Fichier à indexer", "D:\\Documents\\contrat.md", TEXTES, majIndex);
      majIndex();

      // Chercher
      const question = el("textarea", {
        class: "locaryn-textarea",
        id: "rag-question",
        rows: 4,
        placeholder: "Quelles sont les conditions d'annulation du contrat ?",
      });
      const chercher = bouton("Chercher dans les documents", "principal", () => {});
      const majQuestion = lancer(chercher, zone, "Recherche en cours…", questionPrete, async () => {
        if (this.passages === 0) throw new Error("Aucun document n'est indexé : choisissez d'abord un fichier à indexer.");
        const r = await appeler("answer_question", { query: question.value });
        const passages = (r && r.citations) || [];
        if (!passages.length) return [indication((r && r.note) || "Aucun passage proche de cette question.")];
        return [
          indication(r.note || "Les passages les plus proches de la question."),
          ...passages.map((c) =>
            el(
              "article",
              {},
              [
                el("div", { class: "locaryn-field-hint" }, [c.file_path + " · proximité " + Number(c.score).toFixed(2)], { overflowWrap: "anywhere" }),
                texteRendu(c.snippet),
              ],
              { borderTop: "1px solid var(--border)", paddingTop: "12px", display: "flex", flexDirection: "column", gap: "4px" },
            ),
          ),
        ];
      });
      question.addEventListener("input", majQuestion);

      const gauche = pile([
        bloc("Documents indexés", [this.etat, fichier.noeud, el("div", { class: "locaryn-field-actions" }, [indexer]), retour]),
        bloc("", [champ("Question sur vos documents", question), el("div", { class: "locaryn-field-actions" }, [chercher])]),
      ]);
      this.append(colonnes(gauche, zone.noeud, 860, "1280px"));
      void this.lireEtat();
    }

    async lireEtat() {
      try {
        const r = await appeler("rag_status");
        const sources = r.sources || [];
        this.passages = r.chunks;
        this.etat.replaceChildren(
          indication(r.chunks > 0 ? r.chunks + " passages, modèle « " + r.embed_model + " »" : "Aucun document indexé pour le moment."),
          ...sources.map((s) => el("div", { class: "locaryn-field-hint" }, [s], { overflowWrap: "anywhere" })),
        );
      } catch (e) {
        console.warn("[documents] état :", e);
        this.etat.replaceChildren(el("div", { class: "locaryn-gen-error", role: "alert" }, ["Index illisible : " + texteErreur(e)], { overflowWrap: "anywhere" }));
      }
    }
  }

  if (!customElements.get("locaryn-rag-qa-panel")) {
    customElements.define("locaryn-rag-qa-panel", LocarynRagQaPanel);
  }
})();
