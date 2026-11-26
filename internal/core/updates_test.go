package core

import "testing"

func TestUpdateSourceDefaultsPreserveSavedPreferences(t *testing.T) {
	s, _ := testServer(t)
	if e := s.store.Delete("settings", "updates"); e != nil {
		t.Fatal(e)
	}
	initial := s.settings()
	if initial.UpdateURL != DefaultUpdateURL || !initial.AutoCheck || !initial.CheckCodex {
		t.Fatal("new installs should check the project release source", initial)
	}
	for _, target := range []string{"https://updates.example/releases.json", ""} {
		saved := Settings{UpdateURL: target, AutoCheck: false, CheckCodex: false}
		if e := s.store.Put("settings", "updates", saved); e != nil {
			t.Fatal(e)
		}
		if got := s.settings(); got != saved {
			t.Fatal("saved source and disabled checks must remain unchanged", got)
		}
	}
}
