package main

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
)

func TestSettings(t *testing.T) {
	here, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	defer os.Chdir(here)
	db := open("rwc", 8, false)
	defer db.Close()
	var version, mode string
	var sync, fk, busy int
	e := db.QueryRow("SELECT sqlite_version(),synchronous,journal_mode,foreign_keys,timeout FROM pragma_synchronous,pragma_journal_mode,pragma_foreign_keys,pragma_busy_timeout").Scan(&version, &sync, &mode, &fk, &busy)
	if e != nil {
		t.Fatal(e)
	}
	raw, _ := json.Marshal([]any{version, sync, mode, fk, busy})
	fmt.Println(string(raw))
	if sync != 2 || mode != "delete" || fk != 1 || busy != 3000 {
		t.Fatal("wrong SQLite settings")
	}
}
