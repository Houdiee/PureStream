package repository

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io/fs"
	"os"
	"strings"
	"testing"
)

// Every migration is recorded in migrations.sum, in `sha256sum` format, and a recorded one never changes:
// production has already run it, so an edit would only reach new databases and they'd quietly differ. To fix a
// shipped migration, add a new one. Only one never deployed may be edited, with its line updated.
func TestMigrationsUnchanged(t *testing.T) {
	recorded := map[string]string{}
	var order []string
	file, err := os.Open("migrations/migrations.sum")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	for lines := bufio.NewScanner(file); lines.Scan(); {
		sum, name, ok := strings.Cut(lines.Text(), "  ")
		if !ok {
			t.Fatalf("migrations.sum: %q isn't \"<sha256>  <file>\"", lines.Text())
		}
		recorded[name] = sum
		order = append(order, name)
	}

	files, err := fs.Glob(migrationFiles, "migrations/*.sql")
	if err != nil {
		t.Fatal(err)
	}
	present := map[string]bool{}
	for i, path := range files {
		name := strings.TrimPrefix(path, "migrations/")
		present[name] = true
		// Numbered from 1 with no gaps, so the order every database applies them in is the files' order.
		if want := fmt.Sprintf("%05d_", i+1); !strings.HasPrefix(name, want) {
			t.Errorf("%s: expected the number %s (numbered from 00001, no gaps or repeats)", name, strings.TrimSuffix(want, "_"))
		}
		content, err := migrationFiles.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		digest := sha256.Sum256(content)
		sum := hex.EncodeToString(digest[:])
		switch recorded[name] {
		case sum:
		case "":
			t.Errorf("%s is new: add this line to migrations/migrations.sum:\n%s  %s", name, sum, name)
		default:
			t.Errorf("%s changed after it was recorded: a shipped migration never changes; undo the edit and add a new migration", name)
		}
	}
	for _, name := range order {
		if !present[name] {
			t.Errorf("%s is recorded but gone: a shipped migration is never removed", name)
		}
	}
}
