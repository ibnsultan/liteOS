<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * drive_openings: which administrator opened whose drive on which day (App\Support\OtherDrives), one row per owner,
 * administrator and day, so the owner is told once at their next sign-in (seen_at set then).
 */
return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('drive_openings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('owner_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('admin_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('admin_name', 120);
            $table->date('opened_on');
            $table->timestamp('seen_at')->nullable();
            $table->timestamps();
            $table->unique(['owner_id', 'admin_id', 'opened_on']);
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('drive_openings');
    }
};
