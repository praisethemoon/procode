/* The branch registry: .lap/branches.json in a parent folder lists the
 * branches started from it and where their folders are. It is
 * machine-local (a path means nothing on another machine), neither history
 * nor a cache — nothing rebuilds it — and hints only: no command fails
 * because of what it says, and an entry is checked before it is used.
 */
#ifndef LAP_BRANCHES_H
#define LAP_BRANCHES_H

#include "rec.h"

#define LAP_BRANCHES_NAME "branches.json"
#define LAP_FORGOTTEN_NAME "forgotten"
#define LAP_BRANCH_CACHE_NAME "branchcache"

typedef struct {
    const char *id;      /* the branch's lineage, 12 hex digits */
    const char *name;    /* what people type */
    const char *path;    /* the branch folder, absolute, '/' separators */
    const char *base;    /* the parent's head the branch started from */
    const char *started; /* ISO-8601 UTC */
    const char *via;     /* not saved: found in this branch's registry by
                            branches_load_deep; NULL for this folder's own */
} BranchEntry;

typedef struct {
    BranchEntry *v;
    int32_t n;
    int32_t cap;
} Branches;

/* Reads lapdir/branches.json. A missing or unreadable file, or one that is
 * not the registry's shape, reads as no branches: hints never fail a
 * command. Entries missing a field are skipped. */
void branches_load(Arena *a, const char *lapdir, Branches *out);
/* branches_load, then the registry of every listed branch whose folder is
 * still that branch, and theirs in turn: the branches started from this
 * folder or from any of its branches, each nested one with via set. Read
 * only: saving it would copy other folders' entries here. */
void branches_load_deep(Arena *a, const char *lapdir, Branches *out);
/* Writes lapdir/branches.json atomically. */
bool branches_save(Arena *a, const char *lapdir, const Branches *b);
/* Whether lap branch forget named this lineage in this folder: one id a line
 * in lapdir/forgotten, this machine's like the registry. A branch with
 * chunks here stays known by them; this only keeps it off the list. */
bool branches_forgotten(Arena *a, const char *lapdir, const char *id);
/* Adds id to that file. */
bool branches_remember_forgotten(Arena *a, const char *lapdir, const char *id);
/* The entry whose id or name is key, or NULL. */
const BranchEntry *branches_find(const Branches *b, const char *key);
void branches_add(Arena *a, Branches *b, BranchEntry e);
/* The first entry of b that is a live branch of folder: its folder is
 * still that branch and its .lap/parent names folder (however spelled).
 * NULL when there is none — b is then a copy of another folder's registry
 * (brought by copying the folder), not folder's own. */
const BranchEntry *branches_live_of(Arena *a, const Branches *b,
                                    const char *folder);
/* Whether folder root (its .lap at lapdir), whose .lap/lineage names
 * branch `lineage`, is a copy of that branch rather than the branch: its
 * .lap/parent's registry places the branch in another folder, which is
 * there and still that branch. *original is then that folder. A branch
 * moved away (its registered folder gone, or no longer that branch) is not
 * a copy: it is the branch, not yet told where it went. */
bool branches_copy_of(Arena *a, const char *lapdir, const char *root,
                      const char *lineage, const char **original);

/* The order branch list shows b's entries in, as indexes into b->v: each
 * entry followed, depth first, by the branches started from it (their via
 * its id), roots in b's order. out holds b->n; the count is returned. */
int32_t branches_tree_order(Arena *a, const Branches *b, int32_t *out);

/* What reading a branch's whole history found, saved so it is read once.
 * Records are hash-chained, so its last record's hash names all of it: an
 * entry cannot go stale, only stop being asked for. A missing or damaged file
 * reads as empty, and the file may be deleted at any time. */
typedef struct {
    const char *id, *tail, *merged; /* merged: "-" when never merged */
    int32_t since_base, since_merge;
    bool used; /* asked for by this command; the others are not saved */
} BranchCacheEntry;
typedef struct {
    const char *lapdir;
    BranchCacheEntry *v;
    int32_t n, cap;
    bool added;
} BranchCache;
void branch_cache_load(Arena *a, const char *lapdir, BranchCache *c);
/* Writes the entries, when they differ from the file: all of them, or with
 * used_only those this command used, which drops the ones no branch asks for
 * now. A cache that cannot be written costs the next command its time,
 * nothing else. */
void branch_cache_save(Arena *a, BranchCache *c, bool used_only);

/* What the parent knows of one registered branch. An entry is checked,
 * never trusted: its folder counts only while it exists and its .lap is
 * that branch. The branch's history is read from that folder, else from
 * its chunks in the parent. */
typedef struct {
    bool present;       /* its folder is there and still this branch */
    bool readable;      /* its history could be read */
    const char *head;   /* the hash of its last record, when readable */
    const char *merged; /* the head the last merge of it adopted, or NULL */
    int32_t since_base; /* commits after its start; -1 when not readable */
    int32_t since_merge; /* commits after the last merged head; -1 idem */
    const char **stopped; /* files a merge of it stopped, for good */
    const char **stopped_at; /* the first commit to each not adopted */
    int32_t nstopped;
    /* "active", "merged" (adopted up to its head), "partly merged" (a file
     * stopped), or "missing" (its folder is gone, and it was not merged
     * up to its head) */
    const char *state;
} BranchStatus;

/* The status of entry e of the registry in lapdir, whose own history
 * (holding any merge records) is log. */
void branches_status(Arena *a, const char *lapdir, const RecLog *log,
                     const BranchEntry *e, BranchCache *cache,
                     BranchStatus *out);
/* A nested branch as a folder lists it: merged when its head was adopted
 * into that folder or into the branch it started from. Of its status there
 * (via) and here, the one that went further — merged whole, over merged in
 * part, over not merged; via's when they are level. */
const BranchStatus *branches_status_nearer(const BranchStatus *via,
                                           const BranchStatus *here);

#endif /* LAP_BRANCHES_H */
