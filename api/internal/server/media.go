package server

import (
	"database/sql"
	"errors"
	"net/http"
	"path"
	"strconv"
)

// handleMedia streams an attachment from the media root. http.ServeContent
// takes care of Range requests (seeking in video/voice notes) and caching.
func (s *Server) handleMedia(w http.ResponseWriter, r *http.Request) {
	if s.mediaRoot == nil {
		writeError(w, http.StatusServiceUnavailable, errors.New("no media root configured (set --media or CHAT_MEDIA_ROOT)"))
		return
	}

	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, errors.New("invalid attachment id"))
		return
	}

	var (
		relPath  sql.NullString
		mimeType sql.NullString
	)
	err = s.db.QueryRowContext(r.Context(),
		`SELECT rel_path, mime_type FROM attachments WHERE id = ?`, id,
	).Scan(&relPath, &mimeType)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusNotFound, errors.New("attachment not found"))
		return
	case err != nil:
		writeError(w, http.StatusInternalServerError, err)
		return
	case !relPath.Valid:
		writeError(w, http.StatusNotFound, errors.New("attachment not linked to a file; run link-media"))
		return
	}

	// os.Root refuses paths that escape the media root.
	f, err := s.mediaRoot.Open(relPath.String)
	if err != nil {
		writeError(w, http.StatusNotFound, errors.New("file missing from media root"))
		return
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	if mimeType.Valid {
		w.Header().Set("Content-Type", mimeType.String)
	}
	// Exported media never changes for a given filename.
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeContent(w, r, path.Base(relPath.String), st.ModTime(), f)
}
