package soundscapes

import (
	"context"
	"os"
	"path/filepath"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("Legacy soundscape import", func() {
	It("converts aliases, shared variants, scripts, music, ranges, and stable keys", func() {
		root := GinkgoT().TempDir()
		writeLegacyFile(root, "pack.json", `{"id":"test","name":"Test pack","author":"BowieD"}`)
		writeLegacyFile(root, "forest/soundscape.json", `{"uniqueId":"scene-stable-id","name":"Forest","tags":["location:forest"]}`)
		writeLegacyFile(root, "forest/ambient/wind.json", `{"path":"../../common/ambient/wind.json"}`)
		writeLegacyFile(root, "common/ambient/wind.json", `{"name":"Wind","ignorePan":false,"pan":[0.25,0.75],"volume":0.4}`)
		writeLegacyFile(root, "common/ambient/wind.flac", "wind")
		writeLegacyFile(root, "forest/sounds/birds.json", `{"path":"../../common/sounds/birds.json"}`)
		writeLegacyFile(root, "common/sounds/birds.json", `{"name":"Birds","initialDelay":5,"repeat":{"minSeconds":20,"maxSeconds":40},"pan":[0,1],"pitch":[0.9,1.1],"volume":[0.2,0.5]}`)
		writeLegacyFile(root, "common/sounds/birds/one.flac", "bird-one")
		writeLegacyFile(root, "common/sounds/birds/two.flac", "bird-two")
		writeLegacyFile(root, "forest/scenarios/events.json", `{"name":"Events","pan":0.5,"scenarios":[{"name":"Bird and echo","nodes":["play ../sounds/birds.json","wait 750","play_no_wait ../sounds/birds.json"]}]}`)
		writeLegacyFile(root, "forest/music/music.json", `[{"path":"../../common/music/theme.json"}]`)
		writeLegacyFile(root, "common/music/theme.json", `{"name":"Theme","artist":"Composer","volume":0.5}`)
		writeLegacyFile(root, "common/music/theme.flac", "music")

		store := NewStore(GinkgoT().TempDir())
		service := NewService(nil, store, fakeProber{})
		plans, err := service.importLegacy(context.Background(), root, false)
		Expect(err).NotTo(HaveOccurred())
		Expect(plans).To(HaveLen(1))
		Expect(service.commitImportPlan(context.Background(), plans[0])).To(Succeed())
		scene, err := store.Scene(plans[0].scene.ID)
		Expect(err).NotTo(HaveOccurred())
		Expect(scene.Collection).To(Equal(&Collection{ID: "test", Name: "Test pack"}))
		Expect(scene.Author).To(Equal("BowieD"))
		Expect(scene.Published).To(BeFalse())
		Expect(scene.Voices).To(HaveLen(4))
		Expect(scene.Voices[0].Kind).To(Equal("ambient"))
		Expect(scene.Voices[0].Spatial.Pan).To(Equal(Range{Min: -0.5, Max: 0.5, set: true}))
		Expect(scene.Voices[1].Trigger.IntervalSeconds).To(Equal(Range{Min: 20, Max: 40, set: true}))
		Expect(scene.Voices[2].Scenarios[0].Steps).To(HaveLen(3))
		Expect(scene.Voices[2].Scenarios[0].Steps[1].Seconds).To(Equal(Fixed(0.75)))
		Expect(scene.Voices[2].Scenarios[0].Steps[2].WaitUntilEnded).To(BeFalse())
		Expect(scene.Voices[3].Tracks).To(HaveLen(1))
		assets, err := store.Assets()
		Expect(err).NotTo(HaveOccurred())
		Expect(assets).To(HaveLen(4), "shared descriptors must be imported only once")
		pools, err := store.Pools()
		Expect(err).NotTo(HaveOccurred())
		Expect(pools).To(HaveLen(1))

		secondStore := NewStore(GinkgoT().TempDir())
		secondService := NewService(nil, secondStore, fakeProber{})
		secondPlans, err := secondService.importLegacy(context.Background(), root, false)
		Expect(err).NotTo(HaveOccurred())
		for index := range scene.Voices {
			Expect(secondPlans[0].scene.Voices[index].Key).To(Equal(scene.Voices[index].Key))
		}
	})
})

func writeLegacyFile(root, name, contents string) {
	GinkgoHelper()
	path := filepath.Join(root, filepath.FromSlash(name))
	Expect(os.MkdirAll(filepath.Dir(path), 0755)).To(Succeed())
	Expect(os.WriteFile(path, []byte(contents), 0600)).To(Succeed())
}
