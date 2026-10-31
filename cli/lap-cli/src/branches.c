#include "branches.h"

#include "hist.h"
#include "json.h"
#include "platform.h"

static void path_of(const char *lapdir, char *out, size_t outsz) {
    snprintf(out, outsz, "%s/%s", lapdir, LAP_BRANCHES_NAME);
}

void branches_add(Arena *a, Branches *b, BranchEntry e) {
    if (b->n == b->cap) {
        int32_t ncap = b->cap ? b->cap * 2 : 4;
        b->v = (BranchEntry *)arena_realloc(
            a, b->v, (size_t)b->cap * sizeof(BranchEntry),
            (size_t)ncap * sizeof(BranchEntry));
        b->cap = ncap;
    }
    b->v[b->n++] = e;
}

void branches_load(Arena *a, const char *lapdir, Branches *out) {
    memset(out, 0, sizeof *out);
    char path[LAP_PATH_MAX];
    path_of(lapdir, path, sizeof path);
    char *data;
    size_t len;
    if (!plat_is_file(path) || !plat_read_file(a, path, &data, &len))
        return;
    char err[128];
    JVal *v = json_parse(a, data, len, err, sizeof err);
    if (!v || v->t != J_ARR)
        return;
    for (size_t i = 0; i < v->arr.n; i++) {
        const JVal *o = v->arr.items[i];
        if (o->t != J_OBJ)
            continue;
        BranchEntry e;
        e.id = jobj_str(o, "id");
        e.name = jobj_str(o, "name");
        e.path = jobj_str(o, "path");
        e.base = jobj_str(o, "base");
        e.started = jobj_str(o, "started");
        e.via = NULL;
        if (e.id && e.name && e.path && e.base && e.started)
            branches_add(a, out, e);
    }
}

void branches_load_deep(Arena *a, const char *lapdir, Branches *out) {
    branches_load(a, lapdir, out);
    for (int32_t i = 0; i < out->n; i++) { /* grows as registries join */
        char lap[LAP_PATH_MAX], lineage[HIST_LINEAGE_MAX], err[128];
        snprintf(lap, sizeof lap, "%s/%s", out->v[i].path, LAP_DIR);
        if (!plat_is_dir(lap) ||
            !hist_folder_lineage(a, lap, lineage, err, sizeof err) ||
            strcmp(lineage, out->v[i].id) != 0)
            continue; /* gone, or no longer that branch */
        Branches sub;
        branches_load(a, lap, &sub);
        const char *via = out->v[i].id;
        for (int32_t j = 0; j < sub.n; j++) {
            if (branches_find(out, sub.v[j].id))
                continue;
            BranchEntry e = sub.v[j];
            e.via = via;
            branches_add(a, out, e);
        }
    }
}

bool branches_save(Arena *a, const char *lapdir, const Branches *b) {
    StrBuf sb;
    sb_init(&sb, a);
    sb_puts(&sb, "[");
    for (int32_t i = 0; i < b->n; i++) {
        const BranchEntry *e = &b->v[i];
        sb_puts(&sb, i ? ",\n " : "");
        sb_puts(&sb, "{\"id\":");
        json_escape_c(&sb, e->id);
        sb_puts(&sb, ",\"name\":");
        json_escape_c(&sb, e->name);
        sb_puts(&sb, ",\"path\":");
        json_escape_c(&sb, e->path);
        sb_puts(&sb, ",\"base\":");
        json_escape_c(&sb, e->base);
        sb_puts(&sb, ",\"started\":");
        json_escape_c(&sb, e->started);
        sb_puts(&sb, "}");
    }
    sb_puts(&sb, "]\n");
    size_t len = sb.len;
    char *data = sb_finish(&sb);
    char path[LAP_PATH_MAX];
    path_of(lapdir, path, sizeof path);
    return plat_write_file_atomic(path, data, len);
}

static void cache_path(const char *lapdir, char *out, size_t outsz) {
    snprintf(out, outsz, "%s/%s", lapdir, LAP_BRANCH_CACHE_NAME);
}

void branch_cache_load(Arena *a, const char *lapdir, BranchCache *c) {
    memset(c, 0, sizeof *c);
    c->lapdir = arena_strdup(a, lapdir);
    char path[LAP_PATH_MAX];
    cache_path(lapdir, path, sizeof path);
    char *data;
    size_t len;
    if (!plat_read_file(a, path, &data, &len))
        return;
    for (char *line = data; line && *line;) {
        char *nl = strchr(line, '\n');
        if (!nl)
            break; /* a torn last line */
        *nl = '\0';
        char id[HIST_LINEAGE_MAX], tail[65], merged[65];
        int32_t base, since;
        if (sscanf(line, "%15s %64s %64s %d %d", id, tail, merged, &base,
                   &since) == 5 &&
            strlen(tail) == 64) {
            ARENA_GROW(a, c->v, c->n, c->cap, BranchCacheEntry);
            c->v[c->n++] = (BranchCacheEntry){
                arena_strdup(a, id), arena_strdup(a, tail),
                arena_strdup(a, merged), base, since, false};
        }
        line = nl + 1;
    }
}

void branch_cache_save(Arena *a, BranchCache *c, bool used_only) {
    bool dropped = false;
    StrBuf sb;
    sb_init(&sb, a);
    for (int32_t i = 0; i < c->n; i++) {
        const BranchCacheEntry *e = &c->v[i];
        if (used_only && !e->used) {
            dropped = true;
            continue;
        }
        sb_printf(&sb, "%s %s %s %d %d\n", e->id, e->tail, e->merged,
                  e->since_base, e->since_merge);
    }
    if (!c->added && !dropped)
        return;
    char path[LAP_PATH_MAX];
    cache_path(c->lapdir, path, sizeof path);
    size_t total = sb.len;
    plat_write_file_atomic(path, sb_finish(&sb), total);
    c->added = false;
}

static BranchCacheEntry *cache_find(BranchCache *c, const char *id,
                                    const char *tail, const char *merged) {
    for (int32_t i = 0; c && i < c->n; i++) {
        BranchCacheEntry *e = &c->v[i];
        if (strcmp(e->tail, tail) == 0 && strcmp(e->id, id) == 0 &&
            strcmp(e->merged, merged) == 0)
            return e;
    }
    return NULL;
}

void branches_status(Arena *a, const char *lapdir, const RecLog *log,
                     const BranchEntry *e, BranchCache *cache,
                     BranchStatus *out) {
    memset(out, 0, sizeof *out);
    out->since_base = out->since_merge = -1;
    char elap[LAP_PATH_MAX], lineage[HIST_LINEAGE_MAX], err[512];
    snprintf(elap, sizeof elap, "%s/%s", e->path, LAP_DIR);
    out->present = plat_is_dir(elap) &&
                   hist_folder_lineage(a, elap, lineage, err, sizeof err) &&
                   strcmp(lineage, e->id) == 0;

    /* what merges of it adopted, and the files they stopped */
    StrSet seen;
    strset_init(&seen, a);
    int32_t cap = 0;
    for (int32_t i = 0; log && i < log->count; i++) {
        const Rec *m = &log->v[i];
        if (m->type != REC_MERGE || strcmp(m->branch, e->id) != 0)
            continue;
        out->merged = m->head;
        for (int32_t k = 0; k < m->stopped_n; k++) {
            if (!strset_add(&seen, m->stopped_file[k]))
                continue;
            if (out->nstopped == cap) {
                int32_t ncap = cap ? cap * 2 : 4;
                out->stopped = (const char **)arena_realloc(
                    a, out->stopped, (size_t)cap * sizeof(char *),
                    (size_t)ncap * sizeof(char *));
                out->stopped_at = (const char **)arena_realloc(
                    a, out->stopped_at, (size_t)cap * sizeof(char *),
                    (size_t)ncap * sizeof(char *));
                cap = ncap;
            }
            out->stopped_at[out->nstopped] = m->stopped_at[k];
            out->stopped[out->nstopped++] = m->stopped_file[k];
        }
    }

    /* its history: from its folder, else from its chunks here */
    Hist h;
    char *data;
    size_t len;
    RecLog blog;
    bool opened =
        out->present
            ? hist_open_folder(a, elap, &h, err, sizeof err)
            : hist_open_lineage(a, lapdir, e->id, &h, err, sizeof err);
    /* its last record names its whole history: known, it need not be read */
    char tail[65];
    const char *mkey = out->merged ? out->merged : "-";
    bool tailed = cache && opened && hist_tail_hash(a, &h, tail) &&
                  strcmp(tail, LAP_HASH_ZERO) != 0;
    BranchCacheEntry *known = tailed ? cache_find(cache, e->id, tail, mkey)
                                     : NULL;
    if (known) {
        known->used = true;
        out->readable = true;
        out->head = arena_strdup(a, tail);
        out->since_base = known->since_base;
        out->since_merge = known->since_merge;
    } else {
        out->readable = opened && hist_read_all(a, &h, &data, &len) &&
                        rec_log_parse(a, data, len, NULL, NULL, &blog, err,
                                      sizeof err) &&
                        blog.count > 0;
    }
    if (out->readable && !known) {
        out->head = blog.v[blog.count - 1].hash;
        /* commits counted from the branch record, and from the merged
         * head; -1 until each is passed */
        int32_t since = -1, after = -1;
        for (int32_t i = 0; i < blog.count; i++) {
            const Rec *r = &blog.v[i];
            if (r->type == REC_BRANCH && strcmp(r->id, e->id) == 0) {
                since = 0;
            } else if (r->type == REC_COMMIT) {
                if (since >= 0)
                    since++;
                if (after >= 0)
                    after++;
            }
            if (out->merged && strcmp(r->hash, out->merged) == 0)
                after = 0;
        }
        out->since_base = since < 0 ? 0 : since;
        out->since_merge =
            out->merged ? (after < 0 ? 0 : after) : out->since_base;
        if (tailed && strcmp(tail, out->head) == 0) {
            ARENA_GROW(a, cache->v, cache->n, cache->cap, BranchCacheEntry);
            cache->v[cache->n++] = (BranchCacheEntry){
                e->id, arena_strdup(a, tail), mkey, out->since_base,
                out->since_merge, true};
            cache->added = true;
        }
    }

    bool whole = out->merged && out->head &&
                 strcmp(out->merged, out->head) == 0 && out->nstopped == 0;
    out->state = whole            ? "merged"
                 : !out->present  ? "missing"
                 : out->nstopped  ? "partly merged"
                                  : "active";
}

/* How far a merge of a branch went: whole, in part, or not at all. */
static int32_t merge_rank(const BranchStatus *s) {
    return strcmp(s->state, "merged") == 0 ? 2 : s->merged ? 1 : 0;
}

const BranchStatus *branches_status_nearer(const BranchStatus *via,
                                           const BranchStatus *here) {
    return merge_rank(here) > merge_rank(via) ? here : via;
}

bool branches_forgotten(Arena *a, const char *lapdir, const char *id) {
    char path[LAP_PATH_MAX];
    snprintf(path, sizeof path, "%s/%s", lapdir, LAP_FORGOTTEN_NAME);
    char *data;
    size_t len;
    if (!plat_read_file(a, path, &data, &len))
        return false;
    size_t n = strlen(id);
    for (const char *p = data; (p = strstr(p, id)) != NULL; p += n) {
        if ((p == data || p[-1] == '\n') && (p[n] == '\n' || p[n] == '\0'))
            return true;
    }
    return false;
}

bool branches_remember_forgotten(Arena *a, const char *lapdir, const char *id) {
    if (branches_forgotten(a, lapdir, id))
        return true;
    char path[LAP_PATH_MAX];
    snprintf(path, sizeof path, "%s/%s", lapdir, LAP_FORGOTTEN_NAME);
    char *data = NULL;
    size_t len = 0;
    StrBuf sb;
    sb_init(&sb, a);
    if (plat_read_file(a, path, &data, &len))
        sb_puts(&sb, data);
    sb_printf(&sb, "%s\n", id);
    size_t total = sb.len;
    return plat_write_file_atomic(path, sb_finish(&sb), total);
}

const BranchEntry *branches_find(const Branches *b, const char *key) {
    for (int32_t i = 0; i < b->n; i++) {
        if (strcmp(b->v[i].id, key) == 0 || strcmp(b->v[i].name, key) == 0)
            return &b->v[i];
    }
    return NULL;
}

const BranchEntry *branches_live_of(Arena *a, const Branches *b,
                                    const char *folder) {
    for (int32_t i = 0; i < b->n; i++) {
        const BranchEntry *e = &b->v[i];
        char elap[LAP_PATH_MAX], lineage[HIST_LINEAGE_MAX], err[256];
        char ppath[LAP_PATH_MAX];
        snprintf(elap, sizeof elap, "%s/%s", e->path, LAP_DIR);
        if (!plat_is_dir(elap) ||
            !hist_folder_lineage(a, elap, lineage, err, sizeof err) ||
            strcmp(lineage, e->id) != 0)
            continue;
        snprintf(ppath, sizeof ppath, "%s/%s", elap, LAP_PARENT_NAME);
        char *data;
        size_t len;
        if (!plat_read_file(a, ppath, &data, &len))
            continue;
        while (len > 0 && (data[len - 1] == '\n' || data[len - 1] == '\r'))
            len--;
        char *parent = arena_strndup(a, data, len);
        if (strcmp(parent, folder) == 0 || plat_same_file(parent, folder))
            return e;
    }
    return NULL;
}

bool branches_copy_of(Arena *a, const char *lapdir, const char *root,
                      const char *lineage, const char **original) {
    char ppath[LAP_PATH_MAX], plap[LAP_PATH_MAX];
    snprintf(ppath, sizeof ppath, "%s/%s", lapdir, LAP_PARENT_NAME);
    char *data;
    size_t len;
    if (!plat_read_file(a, ppath, &data, &len))
        return false;
    while (len > 0 && (data[len - 1] == '\n' || data[len - 1] == '\r'))
        len--;
    if (len == 0)
        return false;
    snprintf(plap, sizeof plap, "%.*s/%s", (int)len, data, LAP_DIR);
    Branches reg;
    branches_load(a, plap, &reg);
    for (int32_t i = 0; i < reg.n; i++) {
        const BranchEntry *e = &reg.v[i];
        if (strcmp(e->id, lineage) != 0)
            continue;
        if (strcmp(e->path, root) == 0 || plat_same_file(e->path, root))
            return false; /* registered here: this folder is the branch */
        char elap[LAP_PATH_MAX], elin[HIST_LINEAGE_MAX], err[256];
        snprintf(elap, sizeof elap, "%s/%s", e->path, LAP_DIR);
        if (!plat_is_dir(elap) ||
            !hist_folder_lineage(a, elap, elin, err, sizeof err) ||
            strcmp(elin, lineage) != 0)
            return false; /* moved: its registered folder is not it */
        *original = e->path;
        return true;
    }
    return false;
}

/* Appends entry i and then, depth first, the entries started from it. */
static void tree_visit(const Branches *b, int32_t i, int32_t *out,
                       int32_t *n, bool *seen, int32_t depth) {
    if (seen[i] || depth > 32)
        return;
    seen[i] = true;
    out[(*n)++] = i;
    for (int32_t j = 0; j < b->n; j++) {
        if (b->v[j].via && strcmp(b->v[j].via, b->v[i].id) == 0)
            tree_visit(b, j, out, n, seen, depth + 1);
    }
}

int32_t branches_tree_order(Arena *a, const Branches *b, int32_t *out) {
    bool *seen = (bool *)arena_alloc0(a, (size_t)(b->n ? b->n : 1) *
                                             sizeof(bool));
    int32_t n = 0;
    for (int32_t i = 0; i < b->n; i++) {
        /* a root: this folder's own, or one whose parent is not listed */
        bool root = b->v[i].via == NULL || branches_find(b, b->v[i].via) == NULL;
        if (root)
            tree_visit(b, i, out, &n, seen, 0);
    }
    for (int32_t i = 0; i < b->n; i++) /* a loop of vias: shown all the same */
        if (!seen[i])
            tree_visit(b, i, out, &n, seen, 0);
    return n;
}
